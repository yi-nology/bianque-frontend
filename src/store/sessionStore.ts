// 会话域唯一 store：REST 拉取与 SSE 事件在此汇流，视图组件只订阅自己需要的切片。
// applyEvent 是唯一的"事件→状态"翻译器：审批建卡、详情重拉、报告拉取都从这里触发。
import { create } from 'zustand';
import * as approvalsApi from '../api/approvals';
import * as reportsApi from '../api/reports';
import * as sessionsApi from '../api/sessions';
import type {
  ApprovalView,
  QueueItemView,
  SessionDetailView,
  SessionSummaryView,
  SessionView,
  StepView,
} from '../types/api';
import type { ReportView } from '../api/reports';
import type { SessionSnapshotView } from '../types/api';
import type { UsageTally, WireEvent } from '../types/domain';
import { isKnownKind } from '../types/events';
import type { MetricsState } from '../runtime/projections';
import { applyMetrics, emptyMetrics } from '../runtime/projections';
import { isTerminalStatus } from '../utils/sessionStatus';
import { markSessionRead } from '../api/sessions';
import { sessionUsageTally } from '../utils/usage';
import { readDraft } from '../utils/composerDraft';
import { useComposerDraftStore } from './composerDraftStore';

// 事件累积上限：超出后丢最老的（回放场景防御长会话内存膨胀）。
const MAX_EVENTS = 1000;
// 轮次锚点事件：user-msg 气泡与轮次边界判定（buildTimeline）的数据源，截断时豁免——
// 观测事件密集的长会话轻松破千，无豁免会把多轮对话气泡整体裁掉、诊断等待屏判定失真。
// 锚点量级 = 轮次数 × 2，豁免不破坏内存上界语义。
const ANCHOR_TYPES = new Set(['user_input', 'session_created']);

// 头部裁剪：被裁掉段里的锚点事件保序保留（重新拼回头部，buildTimeline 会按 id 重排）。
// protectedIds=「加载更早」补回帧的裁剪豁免（批二百九十三追一）——用户显式补的历史
// 不在 live 新帧触发裁剪时被再裁掉；豁免量级=用户点击页数，不破坏内存上界语义。
function capEvents(next: WireEvent[], protectedIds: ReadonlySet<number>): WireEvent[] {
  if (next.length <= MAX_EVENTS) return next;
  const overflow = next.length - MAX_EVENTS;
  const kept = next
    .slice(0, overflow)
    .filter((e) => ANCHOR_TYPES.has(e.type) || protectedIds.has(e.id));
  return kept.length > 0 ? [...kept, ...next.slice(overflow)] : next.slice(overflow);
}

// 「加载更早」补页宽（与回填页宽同口径：服务端 JSON 模式上限 2000，取 500 保守值）。
const EARLIER_PAGE_SIZE = 500;

// 详情重拉合并窗口：一批并发事件只触发一次 GET /sessions/:id。
const REFETCH_DEBOUNCE_MS = 200;

// 会话列表续页宽（批B3 keyset 分页）：与服务端缺省 50 同值显式传（上限 200），
// 首页与续页同宽，「加载更多」步进可预期。
const SESSIONS_PAGE_SIZE = 50;

// deltaKey/DeltaBucket/ThinkSpan 的定义已迁入 runtime/projections/thought
//（批次五百五十六 P3-b task-4b：思维流投影消费这三个符号，定义与消费同层后投影
// 不再反向 import store ⇒ store⇄投影环解除）。此处 re-export 保持 store 对外导出
// 不变（sessionStore.deltas.test 等 import 面不动）；语义注释见投影层原定义。
import { deltaKey, type DeltaBucket, type ThinkSpan } from '../runtime/projections/thought';

export { deltaKey };
export type { DeltaBucket, ThinkSpan };

interface SessionState {
  sessions: SessionSummaryView[];
  listFailCount: number; // 会话列表轮询连续失败次数（批次三百二十六）：成功清零；>0 时侧栏空态显降级警示而非误导「暂无会话」
  sessionsNextCursor: string; // keyset 分页游标（批B3）：空串=已尽/无续页——「加载更多」唯一判尽判据（M-3：team/可见性过滤下 items:[]+非空游标是合法形态，禁止按 items 长度判尽）
  sessionsLoadingMore: boolean; // 列表续拉请求进行中（按钮 loading + 并发短路）
  selectedId: string | null;
  session: SessionView | null;
  steps: StepView[];
  events: WireEvent[]; // 按 id 升序去重累积
  deltas: Record<string, DeltaBucket>; // 流式增量桶（真流式）：key=`${kind}:${step_id}:${iteration}`；权威快照到达即吸收，刻意不入 events（防裁剪污染时间线）
  thinkSpans: Record<string, ThinkSpan>; // 思考窗记账（见 ThinkSpan）；切会话清，轮次 session_created 不清
  approvals: Record<string, ApprovalView>;
  report: string | null; // null=未拉取/待重试（拉取失败也置回 null 以便下次重试）
  reportDeltas: Record<number, string> | null; // report_delta 增量流归并桶（seq→text）；null=无流/权威报告已到。展示层按 seq 升序拼接
  connected: boolean;
  reconnectCount: number; // 断线后已自动重试次数（批三百重连状态透出；0=未断/已连上）
  reconnectTick: number; // 手动重连触发器：bump 使 useSessionEvents 效应重跑（现游标续传不清窗）
  detailError: boolean; // 详情拉取失败（服务不可达/会话消失）——显式错误态替代永远转圈的加载态
  awaitingReply: boolean; // 终态追问已发出、新一轮尚未可见：send→session_created 空窗的等待指示
  needsReview: boolean; // 处置验证未通过（session_finished needs_review）——链路完成但结果待人工复核
  eventsDropped: number; // 事件窗截断计数（二百二十二诚实性）：累计收到的帧数-窗内现存数——超 MAX_EVENTS 被裁且非锚点豁免的帧；观测台以此显形「更早 N 条不在窗内」（补页回收后递减）
  earlierLoading: boolean; // 「加载更早」补页请求进行中（批二百九十三追一）
  earlierExhausted: boolean; // 已补到会话起点（短页/空页），「加载更早」隐藏
  // 指标投影（P2）：用量事件账本 + 延迟（口径单源 runtime/projections/metrics）。
  metrics: MetricsState;
  // 未知类型桶（P2 可观测）：**按 kind 聚合计数**。刻意不存原文——上限 200 条原文会
  // 与 MAX_EVENTS 犯同一类错（把窗口挤满）。判据是「词表里有没有」，不是「载荷迁没迁」。
  unknownKinds: Record<string, number>;
  serverUsage: UsageTally | null; // 服务端账本：详情回包的汇总列独立记账；展示层 displayUsage 取 max，两源相加会重复计费
  liveWatch: boolean; // 实况观看中（最近一次详情回包时会话未终态）：翻终态前已在页面里追完这轮
  reportLive: boolean; // 报告到达瞬间的实况快照：true 时报告卡启用打字机揭示（回放/刷新秒出）
  streamedLive: boolean; // 真流式实况已看过（本会话出现过 text_delta 分片）：权威报告直接秒出，不再打字机重播一遍刚看过的内容
  reportView: ReportView; // 终报受众档位（批次一百四十四）：切换即按档重拉（旧文原地保留到新档到达，不清 null 防「正在生成…」占位闪现）
  // 排队域（批E1）：运行中注入的 admitted 输入管理面前端面——queue API 早已在
  // api/sessions（P2-3），此前 store 零消费、时间线零气泡，本切片是接线不是新建。
  queueItems: QueueItemView[]; // 排队中输入（admitted，准入序；[0]=下一个续跑）
  queueLoading: boolean; // 排队面拉取进行中
  queueError: boolean; // 排队面拉取失败（显式降级；组件据此显示可重试面而非静默消失）
  // 中断回填让位提示 tick（批E2）：输入框已有非空草稿时回填让位，bump 此计数驱动
  // App 弹「已保留你的输入」提示。只增不减的全局通知计数（reconnectTick 同款先例），
  // 不随会话切换重置——消费方按「值变化」边沿触发，与绝对值无关。
  inputKeptTick: number;

  refreshSessions(): void;
  loadQueue(sid: string): Promise<void>;
  promoteQueue(sid: string, inputID: number): Promise<void>;
  removeQueue(sid: string, inputID: number): Promise<void>;
  loadMoreSessions(): Promise<void>;
  selectSession(id: string | null): void;
  clearSelected(): void;
  retryDetail(): void;
  beginAwaitReply(): void;
  setConnected(v: boolean): void;
  setReconnectCount(n: number): void;
  bumpReconnect(): void;
  setReportView(v: ReportView): void;
  upsertApproval(a: ApprovalView): void;
  hydrateSnapshot(snap: SessionSnapshotView): void;
  applyEvent(ev: WireEvent): void;
  // 中断回填（批E2）：取消/失败终态后把当前轮末条 user 消息经 composerDraftStore
  // 预填通道送回输入框（seq+1 驱动既有 Composer effect，确认权在用户），返回是否
  // 回填。触发面在 applyEvent 终态分支；守卫语义见实现处注释。
  backfillOnInterrupt(sid: string): boolean;
  loadEarlier(): Promise<void>;
  loadEarlierAll(maxPages?: number): Promise<void>;
}
// 详情重拉去抖（模块级：不参与渲染）。
let refetchTimer: ReturnType<typeof setTimeout> | null = null;
// 「加载更早」补回帧 id 集（模块级不参与渲染）：capEvents 裁剪豁免名单。
const earlierLoadedIds = new Set<number>();
// 中断回填已处理终态帧 id 集（批E2，模块级不参与渲染）：同一 session_finished 只进
// 一次回填流程（含 skip 分支）——applyEvent 的 id 去重挡住窗内重放，但切会话重开
// 事件窗重建后同帧可再入 switch，此集是幂等的第二道锁（防重复回填/重复提示）。
// 只增不减：session_finished 每 case 生命周期至多一条，量级可忽略。
const interruptBackfillIds = new Set<number>();

export const useSessionStore = create<SessionState>((set, get) => {
  // 详情落库 + 报告联动：succeeded 且有 case_id 时拉渲染版 Markdown。
  // wasLive 在覆盖 liveWatch 前快照：终态回包本身会把它翻 false，报告联动要的是"翻之前在不在场"。
  function applyDetail(d: SessionDetailView): void {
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
      void fetchReport(d.session.case_id, wasLive);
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

  async function fetchReport(caseId: string, live: boolean): Promise<void> {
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

  function refetchDetail(): void {
    if (refetchTimer) return;
    refetchTimer = setTimeout(() => {
      refetchTimer = null;
      const id = get().selectedId;
      if (!id) return;
      sessionsApi
        .getSession(id)
        .then((d) => {
          if (get().selectedId === id) applyDetail(d);
        })
        .catch(() => {
          /* 会话可能已被删除/越权；由用户手动刷新兜底 */
        });
    }, REFETCH_DEBOUNCE_MS);
  }

  // 详情拉取（selectSession 首载与 retryDetail 重试共用）：失败落显式错误态——
  // 此前静默留 null，主区永远停在「加载会话详情」转圈（服务重启后页面无任何出口）。
  function fetchDetail(id: string): void {
    sessionsApi
      .getSession(id)
      .then((d) => {
        if (get().selectedId === id) {
          applyDetail(d);
          set({ detailError: false });
        }
      })
      .catch(() => {
        if (get().selectedId === id) set({ detailError: true });
      });
  }

  // ── 排队域内部件（批E1 fix）──
  //
  // ⚠️ 不做前端自动 promote（E1 首版做过，评审 C-1 撤销，裁定已入 ledger）：后端
  // PromoteSessionInput repo 层守卫 status='running'（repo_session_input.go:206-209），
  // 终态 promote 必回 4090/CONFLICT；且「终态+队列滞留」稳态在后端不存在（failed/
  // timed_out 走 AbandonQueue、取消走 SettleSessionInputs、成功续跑回 created 不落
  // 终态）——首版的 1.5s 定时器要么连发都不发、要么在过期状态竞态窗口（他端注入重开）
  // 误杀刚开的新轮。排队的自动消费是**后端合同**（认领下一轮时 ConsumeSessionInputs
  // 消费全队列），前端只做可见面：turn_ended 即刷排队面 + 手动「提前执行」（running
  // 下真实可用）。

    return {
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
    sessions: [],
    listFailCount: 0,
    sessionsNextCursor: '',
    sessionsLoadingMore: false,
    selectedId: null,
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
    reconnectTick: 0,
    detailError: false,
    awaitingReply: false,
    needsReview: false,
    eventsDropped: 0,
    earlierLoading: false,
    earlierExhausted: false,
    metrics: emptyMetrics(),
    unknownKinds: {},
    serverUsage: null,
    liveWatch: false,
    reportLive: false,
    streamedLive: false,
    reportView: 'full',
    queueItems: [],
    queueLoading: false,
    queueError: false,
    inputKeptTick: 0,

    // ── 中断回填（批E2，MCode「Esc 中断时消息回填输入框」范式）──
    // 取消/失败终态后把当前轮末条 user 消息经 composerDraftStore 预填通道送回输入框
    //（seq+1 驱动既有 Composer effect 并入，确认权在用户——只预填不自动发送）。
    // 宁窄勿吞守卫链（任何一关不过即让位，返回 false）：
    // ① 会话守卫：只处理当前选中会话（applyEvent 全帧守卫之外的双保险，防串台）；
    // ② 尾帧判定：终态帧须是事件窗最新知识——实况中断时 session_finished 恒为尾帧；
    // ③ 幂等记录：同一终态帧只进一次回填流程（含 skip 分支，防重复提示）；
    // ④ 实况在场：liveWatch=false（重开终态会话/历史回放，详情先到事件后补）不回填；
    // ⑤ 末条 user 消息存在且非空（automation 系统直发轮无输入可回）；
    // ⑥ 输入框已有非空草稿（批次254 持久化面镜像实时输入）不覆盖——bump
    //   inputKeptTick 由 App 弹「已保留你的输入」，返回 false。
    // 接管轮（steered）终局在 applyEvent 分支先行短路：onTakeover 已把文本带走。
    backfillOnInterrupt: (sid) => {
      if (sid !== get().selectedId) return false;
      const win = get().events;
      const tail = win[win.length - 1];
      if (!tail || tail.type !== 'session_finished') return false;
      if (interruptBackfillIds.has(tail.id)) return false;
      interruptBackfillIds.add(tail.id);
      if (!get().liveWatch) return false;
      let text = '';
      for (let i = win.length - 1; i >= 0; i--) {
        const e = win[i];
        if (e.id >= tail.id) continue; // 终态帧及其后（若有乱序窗）不算当前轮输入
        if (e.type !== 'user_input') continue;
        const t = typeof e.payload?.text === 'string' ? e.payload.text : '';
        if (t.trim() !== '') {
          text = t;
          break;
        }
      }
      if (text === '') return false;
      if (readDraft(sid).trim() !== '') {
        set((s) => ({ inputKeptTick: s.inputKeptTick + 1 }));
        return false;
      }
      useComposerDraftStore.getState().setDraft(text, 'interrupt');
      return true;
    },

    // ── 排队域动作（批E1）──
    // 接线既有 api/sessions 排队三端点（P2-3）；loadQueue 失败落 queueError 显式降级
    // 不打崩调用方；promote/remove 成功即重载（回刷判据单源），失败原样上抛——自动
    // 续跑路径自捕获静默，气泡按钮路径由 QueueCard 按机器码分派提示（store 不持 toast）。
    loadQueue: async (sid) => {
      set({ queueLoading: true });
      try {
        const r = await sessionsApi.listSessionQueue(sid);
        if (get().selectedId !== sid) return; // 切会话守卫：回包迟到不串台
        set({ queueItems: r.items ?? [], queueLoading: false, queueError: false });
      } catch {
        if (get().selectedId === sid) set({ queueLoading: false, queueError: true });
      }
    },

    promoteQueue: async (sid, inputID) => {
      await sessionsApi.promoteQueueItem(sid, inputID);
      await get().loadQueue(sid);
    },

    removeQueue: async (sid, inputID) => {
      await sessionsApi.deleteQueueItem(sid, inputID);
      await get().loadQueue(sid);
    },

    refreshSessions: () => {
      sessionsApi
        .listSessions()
        .then((r) => {
          // 轮询合并不回缩（批B3）：首页=最新窗口（keyset 新→旧），此前「加载更多」
          // 补出的更早行保留在尾部（session_id 去重）——整表替换会让用户刚翻出的
          // 历史在下一个 10s 轮询里蒸发。已判尽态（游标空且已有数据）维持判尽：
          // 首页游标只说明「首页之后服务端还有」，本地已是全集时不复活按钮。
          const prev = get().sessions;
          const head = new Set(r.items.map((x) => x.session_id));
          const exhausted = prev.length > 0 && get().sessionsNextCursor === '';
          set({
            sessions: [...r.items, ...prev.filter((x) => !head.has(x.session_id))],
            sessionsNextCursor: exhausted ? '' : r.next_cursor,
            listFailCount: 0,
          });
        })
        .catch(() => {
          // 401 由全局回调处理；轮询失败静默——但失败计数显形（批次三百二十六）：
          // 主机高载/网络抖动期间静默吞错会让侧栏停在误导性的「暂无会话」空态。
          set({ listFailCount: get().listFailCount + 1 });
        });
    },

    // 「加载更多」续页（批B3 keyset 分页）：以 sessionsNextCursor 向后翻一页，按
    // session_id 去重追加（服务端窗口漂移出的重叠行不双列）。判尽只认 next_cursor
    // ===''（M-3：team/可见性过滤下「items:[] + 非空游标」是合法形态，按 items 长度
    // 判尽会把分页掐死在空页上）。失败不判尽：游标原地保留，按钮可再点（与「加载
    // 更早」同语义）；进行中并发调用短路不发第二发。
    loadMoreSessions: async () => {
      const cursor = get().sessionsNextCursor;
      if (cursor === '' || get().sessionsLoadingMore) return;
      set({ sessionsLoadingMore: true });
      try {
        const r = await sessionsApi.listSessions({ cursor, limit: SESSIONS_PAGE_SIZE });
        const prev = get().sessions;
        const seen = new Set(prev.map((x) => x.session_id));
        set({
          sessions: [...prev, ...r.items.filter((x) => !seen.has(x.session_id))],
          sessionsNextCursor: r.next_cursor,
          sessionsLoadingMore: false,
        });
      } catch {
        set({ sessionsLoadingMore: false });
      }
    },

    // 终报受众档位切换（批次一百四十四）：置档后按当前会话重拉报告——旧文原地保留到
    // 新档覆盖（不清 report，防「正在生成处理报告…」占位闪现）；无投影会话服务端诚实
    // 回退完整档，前端无需特判。档位是跨会话偏好：selectSession/clearSelected 不重置，
    // 新会话首拉即按当前档。
    setReportView: (v) => {
      if (get().reportView === v) return;
      set({ reportView: v });
      const d = get().session;
      if (d?.case_id && d.status === 'succeeded') void fetchReport(d.case_id, false);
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
      fetchDetail(id);
      // 排队面开箱可见（批E1）：打开会话即拉排队条目——刷新/他端排队后进入会话，
      // 气泡不依赖「再注入一条」才出现。失败落 queueError 显式降级，不打断打开链路。
      void get().loadQueue(id);
    },

    retryDetail: () => {
      const id = get().selectedId;
      if (!id) return;
      set({ detailError: false });
      fetchDetail(id);
    },

    // 终态追问发出后的等待态：立即重拉详情让状态翻 created/running（诊断等待屏接管
    // 后续动画），本轮 session_created 到达时清除。仅终态注入路径使用——运行中排队
    // 路径由气泡「排队中」标签承担反馈。
    // 60s 兜底解除（批次一百五十九）：SSE 断连时 session_created 经 REST 详情重拉
    // 合并不走 applyEvent，指示器曾永久卡死（本地 vite 实弹 observed；生产 SSE 抖动
    // 同型）——正常路径秒清在前，兜底只兜死路；迟到事件到达后集合幂等无副作用。
    beginAwaitReply: () => {
      set({ awaitingReply: true });
      refetchDetail();
      setTimeout(() => {
        if (get().awaitingReply) set({ awaitingReply: false });
      }, 60_000);
    },

    setConnected: (connected) => set({ connected }),
    setReconnectCount: (n) => set({ reconnectCount: n }),
    bumpReconnect: () => set((s) => ({ reconnectTick: s.reconnectTick + 1 })),

    upsertApproval: (a) => set((s) => ({ approvals: { ...s.approvals, [a.approval_id]: a } })),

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
        void fetchReport(snap.session.case_id, false);
      }
    },

    applyEvent: (ev) => {
      // 会话守卫：切会话瞬间旧会话已 resolve 的帧会晚于 state reset 到达（abort 只中止
      // 后续 read），不校验会把旧会话事件串进新会话时间线与用量账本（审批拉取分支
      // 原有同款守卫，此处上提为全事件统一语义）。
      if (ev.session_id !== get().selectedId) return;

      // 未知类型桶（P2 可观测）：词表里没有的类型按 kind 聚合计数。
      // 判据必须是 isKnownKind（词表 90 条）而非 isTypedKind（P1 只迁了 7 条载荷）——
      // 否则 83 条已登记类型全被算成「未知」，真未知信号被噪声淹没。
      // 计数不随事件裁剪回退：它是「后端有、前端不认识」的信号，与事件窗口无关。
      if (!isKnownKind(ev.type)) {
        set((s) => ({ unknownKinds: { ...s.unknownKinds, [ev.type]: (s.unknownKinds[ev.type] ?? 0) + 1 } }));
      }

      // 流式增量分片（真流式）：进独立桶、刻意不入 events——token 级分片量大，入
      // events 会挤爆 MAX_EVENTS 观测窗口、污染时间线；桶在权威快照到达时被吸收。
      if (ev.type === 'reasoning_delta' || ev.type === 'text_delta') {
        const kind = ev.type === 'reasoning_delta' ? 'reasoning' : 'text';
        const seq = ev.payload?.seq;
        const text = ev.payload?.text;
        if (typeof seq !== 'number' || !Number.isInteger(seq) || seq <= 0) return;
        if (typeof text !== 'string' || text === '') return;
        const it = typeof ev.payload?.iteration === 'number' ? ev.payload.iteration : 0;
        const key = deltaKey(kind, ev.step_id, it);
        const prevBucket = get().deltas[key];
        if (prevBucket && seq <= prevBucket.lastSeq) return; // 重复/乱序帧防御
        const prevSpan = kind === 'reasoning' ? get().thinkSpans[key] : undefined;
        set((s) => ({
          deltas: {
            ...s.deltas,
            [key]: {
              text: (prevBucket?.text ?? '') + text,
              lastSeq: seq,
              agent: typeof ev.payload?.agent === 'string' ? ev.payload.agent : (prevBucket?.agent ?? ''),
            },
          },
          // 思考窗随分片落账（分片不入 events，此处是唯一能拿到首末片时刻的地方）
          thinkSpans:
            kind === 'reasoning'
              ? {
                  ...s.thinkSpans,
                  [key]: prevSpan
                    ? { ...prevSpan, last: ev.occurred_at, count: prevSpan.count + 1, lastId: ev.id }
                    : { first: ev.occurred_at, last: ev.occurred_at, count: 1, lastId: ev.id },
                }
              : s.thinkSpans,
          streamedLive: kind === 'text' ? true : s.streamedLive, // 真流式已实况：权威报告秒出不重播
        }));
        return;
      }

      const prev = get().events;
      const last = prev[prev.length - 1];
      if (last && ev.id > last.id) {
        // 快路径：SSE 事件 id 单调递增，直接尾部追加，免去每帧线性去重 + 全量排序
        const next = capEvents([...prev, ev], earlierLoadedIds);
        set({ events: next, eventsDropped: get().eventsDropped + (prev.length + 1 - next.length) });
      } else {
        // 慢路径兜底：重复帧/乱序回放才做线性去重 + 全量排序
        if (prev.some((x) => x.id === ev.id)) return;
        const next = capEvents([...prev, ev].sort((a, b) => a.id - b.id), earlierLoadedIds);
        set({ events: next, eventsDropped: get().eventsDropped + (prev.length + 1 - next.length) });
      }

      // 指标投影累计（在去重之后：重复帧不重复计费）。非用量事件由 applyMetrics
      // 原样返回同一引用（结构共享），故这里的 type 判定只是省一次函数调用。
      if (ev.type === 'llm_usage') {
        set((s) => ({ metrics: applyMetrics(s.metrics, ev) }));
      }

      switch (ev.type) {
        case 'reasoning':
        case 'text': {
          // 权威整段快照到达：吸收同轮增量桶（桶只存活于生成过程中；回放/终稿以权威为准）
          const it = typeof ev.payload?.iteration === 'number' ? ev.payload.iteration : 0;
          const key = deltaKey(ev.type, ev.step_id, it);
          if (get().deltas[key]) {
            set((s) => {
              const next = { ...s.deltas };
              delete next[key];
              return { deltas: next };
            });
          }
          break;
        }
        case 'report_delta': {
          // 报告增量流（SSE 真打字机）：按 seq 归并到桶，展示层升序拼接。防御：seq/text
          // 非法帧直接丢弃；权威报告已到（report 非空）后迟到的 delta 不再入桶——
          // 桶为 null = 流未开始，首帧负责开桶。
          const seq = ev.payload?.seq;
          const text = ev.payload?.text;
          if (typeof seq !== 'number' || !Number.isInteger(seq) || seq <= 0) break;
          if (typeof text !== 'string' || get().report !== null) break;
          set((s) => ({ reportDeltas: { ...(s.reportDeltas ?? {}), [seq]: text } }));
          break;
        }
        case 'session_created':
          // 新一轮编排开始（多轮续跑）：report 是会话级单例（=最新轮尾卡），此处作废
          // 防终态后仍挂旧报告；上一轮结论的常驻显形由 buildTimeline 的 round-report
          // 节点承接（轮组内随 step 项），不清历史只清尾卡（二百一十八）。详情重拉把
          // 状态从终态切回 created/running；等待响应指示同步解除。
          set({ report: null, reportDeltas: null, deltas: {}, streamedLive: false, awaitingReply: false, reportLive: false });
          refetchDetail();
          break;
        case 'approval_requested':
        case 'approval_decided':
        case 'approval_expired': {
          // payload 缺失或非字符串时不得以 '' 等假值为键建审批占位
          const raw = ev.payload?.approval_id;
          const aid = typeof raw === 'string' && raw !== '' ? raw : undefined;
          // 水合已带该单 ⇒ approval_requested 不必再拉：快照给的已是完整视图（首屏请求数
          // 1 而不是 1+N）。但 decided/expired 是**状态变化**，快照里的旧状态不可复用，
          // 仍要拉——把这条豁免写宽就会让决策后的卡片永远停在 pending。
          const hydrated = ev.type === 'approval_requested' && aid !== undefined && get().approvals[aid] !== undefined;
          if (aid && !hydrated) {
            approvalsApi
              .getApproval(aid)
              .then((a) => {
                if (get().selectedId === ev.session_id) get().upsertApproval(a);
              })
              .catch(() => {
                /* 全量视图拉取失败时由 payload 占位卡兜底 */
              });
          }
          if (ev.type !== 'approval_requested') refetchDetail();
          break;
        }
        case 'step_started':
        case 'step_finished':
          refetchDetail();
          break;
        case 'session_finished':
          // needs_review：链路完成但存在失败环节/验证低置信，会话头部标"待人工复核"（后端置位）
          if (ev.payload?.needs_review === true) {
            set({ needsReview: true });
          }
          // 接管轮终局：即将回 created 开新一轮（session_created 到达时重拉），不闪
          // cancelled；也不做中断回填（批E2：onTakeover 已把文本带走，重填是重复打扰）
          if (ev.payload?.steered === true) break;
          // 中断回填（批E2，MCode「Esc 中断时消息回填输入框」范式）：取消/失败终态把
          // 当前轮末条 user 消息送回输入框——链路 Esc/停止 → onStop → cancelSession →
          // 本终态事件 → backfillOnInterrupt → composerDraftStore 预填通道，各环节零新增
          // API。succeeded 正常收尾不回填；timed_out 不在判据（宁窄勿吞，后续按需扩）。
          // 守卫（liveWatch/尾帧/幂等/草稿让位）全在 backfillOnInterrupt 内。
          if (ev.payload?.status === 'cancelled' || ev.payload?.status === 'failed') {
            get().backfillOnInterrupt(ev.session_id);
          }
          refetchDetail();
          break;
        case 'turn_ended':
          // 轮收口即刷新排队面（批E1 fix）：后端在本轮认领下一轮时消费全队列——
          // drain 掉的条目当场从气泡消失，队列气泡永远贴着后端事实。**不自动 promote**：
          // 后端 PromoteSessionInput 守卫 status='running'，前端无合法自动续跑时机
          //（详见上方排队域内部件注释）。事件→状态翻译仍在 applyEvent 单源内，不外溢。
          void get().loadQueue(ev.session_id);
          break;
        default:
          break;
      }
    },

    // 「加载更早」补页（批二百九十三追一）：向后翻页补 store 千条窗之前被裁的段。
    // 游标=窗内最小非锚点事件 id——锚点豁免使窗头恒有会话起点锚点（拿它当游标永远
    // 空页），被裁的非锚点段恒在最小非锚点之下，按此向下补页连贯无洞。补回帧记入
    // 裁剪豁免集（live 会话新帧触发裁剪时不把用户刚补的历史再裁掉）。短页=已到会话
    // 起点判尽；满页零新增（回放进行中的重叠页）不判尽——宁缓勿错，游标推进后再试。
    loadEarlier: async () => {
      const sid = get().selectedId;
      if (!sid || get().earlierLoading || get().earlierExhausted) return;
      let cursor = 0;
      for (const e of get().events) {
        if (!ANCHOR_TYPES.has(e.type)) {
          cursor = e.id;
          break;
        }
      }
      if (cursor <= 0) {
        // 全锚点=窗内无非锚点缺段（未溢出或缺段已补净），无更早可补
        set({ earlierExhausted: true });
        return;
      }
      set({ earlierLoading: true });
      try {
        const rows = await sessionsApi.listEventsBefore(sid, cursor, EARLIER_PAGE_SIZE);
        if (get().selectedId !== sid) return; // 切会话守卫：回包迟到不串台
        const cur = get().events;
        const present = new Set(cur.map((e) => e.id));
        const fresh = rows.filter((e) => !present.has(e.id));
        for (const e of fresh) earlierLoadedIds.add(e.id);
        if (fresh.length > 0) {
          const next = [...cur, ...fresh].sort((a, b) => a.id - b.id);
          // 补回帧此前多计在「不在窗内」里，回收即递减（地板 0）
          set({ events: next, eventsDropped: Math.max(0, get().eventsDropped - fresh.length) });
        }
        if (rows.length < EARLIER_PAGE_SIZE) set({ earlierExhausted: true });
      } catch {
        // 失败保持可重试（按钮原地再点），不判尽
      } finally {
        if (get().selectedId === sid) set({ earlierLoading: false });
      }
    },

    // 批647（F2 根因）：终态会话首载只补尾部一页（批623「避免多页首屏」决策），长会话
    // 早期步骤的 tool_call/tool_result 落在窗外 ⇒ 投影期 observations 为空 ⇒ 步骤卡
    // 「执行过程」面板判据 length>0 不成立而整面板消失。回放场景事件面有界，循环补页
    // 到判尽即可完整还原各步骤观测；页数上限挡病理性超长会话。无进展守卫：补页失败
    // （catch 不判尽）时 events 数不变，继续循环=原地空转，检测到即停。切会话守卫：
    // sid 捕获于入口，中途切走即止步（loadEarlier 每次重读 selectedId，不拦会把
    // 本会话的自动补页错打到新会话头上）。
    loadEarlierAll: async (maxPages = 20) => {
      const sid = get().selectedId;
      for (let page = 0; page < maxPages; page++) {
        if (get().earlierExhausted || get().selectedId !== sid) return;
        const before = get().events.length;
        await get().loadEarlier();
        if (get().earlierExhausted || get().selectedId !== sid) return;
        if (get().events.length <= before) return; // 零新增且未判尽=失败/重叠，止步
      }
    },
  };
});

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
