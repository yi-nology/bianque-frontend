// 详情域切片（批H2 自 sessionStore.ts 按域迁入）：会话详情落库（applyDetail）、
// 报告联动（fetchReport）、去抖重拉（refetchDetail）、详情首载/重试（fetchDetail）、
// 选中切换（selectSession/clearSelected）、快照水合（hydrateSnapshot）与终报受众档位。
// 函数体逐字未动，仅由闭包捕获 set/get 改为模块级函数显式收参（行为等价）；
// refetchDetail 导出供事件域 applyEvent 复用（单源仍是这里）。
import * as reportsApi from '../../api/reports';
import * as sessionsApi from '../../api/sessions';
import type { ApprovalView, SessionDetailView } from '../../types/api';
import { isTerminalStatus } from '../../utils/sessionStatus';
import { markSessionRead } from '../../api/sessions';
import { sessionUsageTally } from '../../utils/usage';
import { emptyMetrics } from '../../runtime/projections';
import { earlierLoadedIds } from './earlierWindow';
import type { SessionGet, SessionSet, SessionState } from './types';

// 详情重拉合并窗口：一批并发事件只触发一次 GET /sessions/:id。
const REFETCH_DEBOUNCE_MS = 200;

// 详情重拉去抖（模块级：不参与渲染）。
let refetchTimer: ReturnType<typeof setTimeout> | null = null;

// 详情落库 + 报告联动：succeeded 且有 case_id 时拉渲染版 Markdown。
// wasLive 在覆盖 liveWatch 前快照：终态回包本身会把它翻 false，报告联动要的是"翻之前在不在场"。
function applyDetail(set: SessionSet, get: SessionGet, d: SessionDetailView): void {
  const wasLive = get().liveWatch;
  const wasTerminal = isTerminalStatus(d.session.status);
  set(() => ({
    session: d.session,
    steps: d.steps,
    // 进入终态即告别实况观看（打字机只在实况追完一轮后到达的报告上启用，回放秒出）。
    liveWatch: !wasTerminal,
    // 服务端汇总独立记账（覆盖式：最新回包即权威），不并入事件账本——回放事件会在事件账本里再记一遍
    serverUsage: sessionUsageTally(d.session),
  }));
  if (d.session.status === 'succeeded' && d.session.case_id && get().report === null) {
    void fetchReport(set, get, d.session.case_id, wasLive);
  }
  // 批六四八未读标记：终态详情到手=「打开过」，落已读游标并刷列表消蓝点。
  // 只在终态触发（运行中 refetch 频繁，没必要每次打点；运行中本就不挂未读）。
  // fire-and-forget：标记失败只意味着蓝点多亮一会，不阻断会话渲染。
  if (wasTerminal) {
    void markSessionRead(d.session.session_id)
      .then(() => get().refreshSessions())
      .catch(() => {});
  }
}

async function fetchReport(set: SessionSet, get: SessionGet, caseId: string, live: boolean): Promise<void> {
  try {
    const md = await reportsApi.getCaseReport(caseId, get().reportView);
    // 权威报告到达即收增量桶：实况期间已按 delta 流式看过（同文，revealed 缓存秒出）
    if (get().session?.case_id === caseId) {
      // 真流式实况看过正文（streamedLive）→ 报告秒出，不打字机重播刚看过的内容
      set({ report: md, reportLive: live && !get().streamedLive, reportDeltas: null });
    }
  } catch {
    // 置回 null（而非 ''）：保留"未拉取"语义，下次 applyDetail 可重试，避免终态会话永远拉不到报告
    if (get().session?.case_id === caseId) set({ report: null });
  }
}

// 详情重拉（去抖）：applyEvent 的事件域与详情域动作共用这一个入口（导出单源）。
export function refetchDetail(set: SessionSet, get: SessionGet): void {
  if (refetchTimer) return;
  refetchTimer = setTimeout(() => {
    refetchTimer = null;
    const id = get().selectedId;
    if (!id) return;
    sessionsApi
      .getSession(id)
      .then((d) => {
        if (get().selectedId === id) applyDetail(set, get, d);
      })
      .catch(() => {
        /* 会话可能已被删除/越权；由用户手动刷新兜底 */
      });
  }, REFETCH_DEBOUNCE_MS);
}

// 详情拉取（selectSession 首载与 retryDetail 重试共用）：失败落显式错误态——
// 此前静默留 null，主区永远停在「加载会话详情」转圈（服务重启后页面无任何出口）。
function fetchDetail(set: SessionSet, get: SessionGet, id: string): void {
  sessionsApi
    .getSession(id)
    .then((d) => {
      if (get().selectedId === id) {
        applyDetail(set, get, d);
        set({ detailError: false });
      }
    })
    .catch(() => {
      if (get().selectedId === id) set({ detailError: true });
    });
}

export function detailDomain(
  set: SessionSet,
  get: SessionGet,
): Pick<
  SessionState,
  | 'selectedId'
  | 'session'
  | 'steps'
  | 'approvals'
  | 'report'
  | 'reportDeltas'
  | 'detailError'
  | 'awaitingReply'
  | 'needsReview'
  | 'serverUsage'
  | 'liveWatch'
  | 'reportLive'
  | 'streamedLive'
  | 'reportView'
  | 'clearSelected'
  | 'selectSession'
  | 'retryDetail'
  | 'beginAwaitReply'
  | 'setReportView'
  | 'upsertApproval'
  | 'hydrateSnapshot'
> {
  return {
    selectedId: null,
    session: null,
    steps: [],
    approvals: {},
    report: null,
    reportDeltas: null,
    detailError: false,
    awaitingReply: false,
    needsReview: false,
    serverUsage: null,
    liveWatch: false,
    reportLive: false,
    streamedLive: false,
    reportView: 'full',

    // 关闭当前会话：清全部会话内切片（不含 connected——连接态归 useSessionEvents
    // 独占管理；不含 reportView/inputKeptTick——跨会话偏好与全局通知计数）。
    clearSelected: () => {
      earlierLoadedIds.clear();
      set({
        selectedId: null, session: null, steps: [], events: [], deltas: {}, thinkSpans: {}, approvals: {},
        report: null, reportDeltas: null, metrics: emptyMetrics(), unknownKinds: {}, serverUsage: null,
        detailError: false, awaitingReply: false, needsReview: false, liveWatch: false, reportLive: false, streamedLive: false,
        eventsDropped: 0, earlierLoading: false, earlierExhausted: false, reconnectCount: 0,
        queueItems: [], queueLoading: false, queueError: false,
      });
    },

    // 切换会话：重置全部会话内切片，再拉详情（竞态防护：回包时校验选中态）。
    selectSession: (id) => {
      // ⭐ 选中即写 URL（2026-11-12 实弹，D1 根因修复）：`#/sessions/<id>` 此前**唯一**写点
      //   在 assetNavStore.openSession —— 只有列表/命令面板等 13 处入口接了它，而裸调
      //   selectSession 的入口（直发建会话、CreateSessionModal、分叉、ShareView、
      //   ExpertsView、ChainsView）全漏 ⇒ 详情在渲染、URL 却停在 #/sessions 或**源会话**
      //   （分叉实弹：POST /fork 200、新会话已建、URL 恒源会话 ⇒ 刷新回旧会话，
      //   分享链接指错对象）。这正是批次二百「URL 恒 #/sessions 刷新即丢选中」修列表
      //   入口时**收敛不彻底**留下的病——第二次靠「逐调用点补」补不住了，收进单源：
      //   谁选中谁写 URL，新调用点结构性不可能漏。
      //   用 replaceState（不触发 hashchange）⇒ 与 App 深链 handler 无回环；同值不写。
      if (typeof window !== 'undefined' && window.history?.replaceState) {
        const target = id ? `#/sessions/${id}` : '#/sessions';
        if (window.location.hash !== target) window.history.replaceState(null, '', target);
      }
      // 同 id 重选幂等短路（sess-1030 实弹）：深链 mount/StrictMode 双击效、侧栏重点击、
      // openSession 回跳都会对当前会话再打一发 selectSession。若按切换处理：connected
      // 被踩 false 而 useSessionEvents 依赖（sessionID/reconnectTick）不变不重连 → 芯片
      // 永卡「连接断开 · 立即重连」（SSE 流仍在推，连接态与真实连接矛盾且无重试痕迹）；
      // 事件窗被清且游标不重放 → 时间线静默丢帧。同 id 只走 retryDetail 语义（清错+重拉
      // 详情），连接态归 useSessionEvents 独占管理，切会话（id 变化）才全量重置。
      if (id && id === get().selectedId) {
        get().retryDetail();
        return;
      }
      // 取消上一会话遗留的去抖重拉，避免旧会话详情回包串台
      if (refetchTimer) {
        clearTimeout(refetchTimer);
        refetchTimer = null;
      }
      earlierLoadedIds.clear();
      set({
        selectedId: id,
        session: null,
        steps: [],
        events: [],
        deltas: {},
        thinkSpans: {},
        approvals: {},
        report: null,
        reportDeltas: null,
        connected: false,
        reconnectCount: 0,
        detailError: false,
        awaitingReply: false,
        needsReview: false,
        metrics: emptyMetrics(),
        unknownKinds: {},
        serverUsage: null,
        liveWatch: false,
        reportLive: false,
        streamedLive: false,
        eventsDropped: 0,
        earlierLoading: false,
        earlierExhausted: false,
        queueItems: [],
        queueLoading: false,
        queueError: false,
      });
      if (!id) return;
      fetchDetail(set, get, id);
      // 排队面开箱可见（批E1）：打开会话即拉排队条目——刷新/他端排队后进入会话，
      // 气泡不依赖「再注入一条」才出现。失败落 queueError 显式降级，不打断打开链路。
      void get().loadQueue(id);
    },

    retryDetail: () => {
      const id = get().selectedId;
      if (!id) return;
      set({ detailError: false });
      fetchDetail(set, get, id);
    },

    // 终态追问发出后的等待态：立即重拉详情让状态翻 created/running（诊断等待屏接管
    // 后续动画），本轮 session_created 到达时清除。仅终态注入路径使用——运行中排队
    // 路径由气泡「排队中」标签承担反馈。
    // 60s 兜底解除（批次一百五十九）：SSE 断连时 session_created 经 REST 详情重拉
    // 合并不走 applyEvent，指示器曾永久卡死（本地 vite 实弹 observed；生产 SSE 抖动
    // 同型）——正常路径秒清在前，兜底只兜死路；迟到事件到达后集合幂等无副作用。
    beginAwaitReply: () => {
      set({ awaitingReply: true });
      refetchDetail(set, get);
      setTimeout(() => {
        if (get().awaitingReply) set({ awaitingReply: false });
      }, 60_000);
    },

    upsertApproval: (a) => set((s) => ({ approvals: { ...s.approvals, [a.approval_id]: a } })),

    // 终报受众档位切换（批次一百四十四）：置档后按当前会话重拉报告——旧文原地保留到
    // 新档覆盖（不清 report，防「正在生成处理报告…」占位闪现）；无投影会话服务端诚实
    // 回退完整档，前端无需特判。档位是跨会话偏好：selectSession/clearSelected 不重置，
    // 新会话首拉即按当前档。
    setReportView: (v) => {
      if (get().reportView === v) return;
      set({ reportView: v });
      const d = get().session;
      if (d?.case_id && d.status === 'succeeded') void fetchReport(set, get, d.case_id, false);
    },

    // 首屏水合（P2）：把快照当**唯一事实**写入，并清空上一个会话/上一次回放留下的事件面。
    //
    // 为什么清 events 而不合并：快照给的是「此刻的会话事实」，事件窗是按 after 游标续传的
    // 增量流——合并两次水合的旧帧会让时间线出现「同一轮两份」。清空之后 SSE 以
    // after=last_event_id 订阅（回放式，见 useSessionEvents），快照之后的事件一条不少。
    // 审批直接取关系型事实（不分状态）：零事件回放时审批卡照样在首屏。
    hydrateSnapshot: (snap) => {
      const sid = snap.session.session_id;
      earlierLoadedIds.clear();
      if (refetchTimer) {
        clearTimeout(refetchTimer);
        refetchTimer = null;
      }
      const approvals: Record<string, ApprovalView> = {};
      for (const a of snap.approvals) approvals[a.approval_id] = a;
      set({
        selectedId: sid,
        session: snap.session,
        steps: snap.steps,
        approvals,
        events: [],
        deltas: {},
        thinkSpans: {},
        report: null,
        reportDeltas: null,
        metrics: emptyMetrics(),
        unknownKinds: {},
        serverUsage: sessionUsageTally(snap.session),
        liveWatch: !isTerminalStatus(snap.session.status),
        reportLive: false,
        streamedLive: false,
        eventsDropped: 0,
        earlierLoading: false,
        earlierExhausted: false,
        detailError: false,
        awaitingReply: false,
        needsReview: false,
      });
      // 已结束会话的报告不随快照下发（快照复用 session.final_report，但报告卡的受众档位
      // 渲染仍走报告端点）——与 applyDetail 同一条件、同一入口，不另写一份判断。
      if (snap.session.status === 'succeeded' && snap.session.case_id) {
        void fetchReport(set, get, snap.session.case_id, false);
      }
    },
  };
}

// 实况报告增量归并（展示层选择器）：按 seq 升序拼接；无流/空桶返回 null——
// 与「已到齐的空文本」区分，调用方以 null 判「没有实况报告卡」。
export function liveReportText(deltas: Record<number, string> | null): string | null {
  if (!deltas) return null;
  const keys = Object.keys(deltas)
    .map(Number)
    .sort((a, b) => a - b);
  if (keys.length === 0) return null;
  let out = '';
  for (const k of keys) out += deltas[k];
  return out;
}
