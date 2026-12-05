// 事件域切片（批H2 自 sessionStore.ts 按域迁入）：事件窗累积（capEvents 千条上限 +
// 锚点/补回豁免）、流式增量桶（deltas/thinkSpans）、指标与未知类型账本、「加载更早」
// 补页、中断回填（backfillOnInterrupt）。
// ⭐ applyEvent 仍是唯一的"事件→状态"翻译器（单源不动）：函数体逐字未动，仅随文件
// 迁移；跨域协作（详情重拉/排队刷新）经 get() 动作或 ./detail 导出的 refetchDetail，
// 不新增语义。
import * as approvalsApi from '../../api/approvals';
import * as sessionsApi from '../../api/sessions';
import type { WireEvent } from '../../types/domain';
import { isKnownKind } from '../../types/events';
import { applyMetrics, emptyMetrics } from '../../runtime/projections';
import { deltaKey } from '../../runtime/projections/thought';
import { readDraft } from '../../utils/composerDraft';
import { useComposerDraftStore } from '../composerDraftStore';
import { earlierLoadedIds } from './earlierWindow';
import { refetchDetail } from './detail';
import type { SessionGet, SessionSet, SessionState } from './types';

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

// 中断回填已处理终态帧 id 集（批E2，模块级不参与渲染）：同一 session_finished 只进
// 一次回填流程（含 skip 分支）——applyEvent 的 id 去重挡住窗内重放，但切会话重开
// 事件窗重建后同帧可再入 switch，此集是幂等的第二道锁（防重复回填/重复提示）。
// 只增不减：session_finished 每 case 生命周期至多一条，量级可忽略。
const interruptBackfillIds = new Set<number>();

export function eventsDomain(
  set: SessionSet,
  get: SessionGet,
): Pick<
  SessionState,
  | 'events'
  | 'deltas'
  | 'thinkSpans'
  | 'eventsDropped'
  | 'earlierLoading'
  | 'earlierExhausted'
  | 'metrics'
  | 'unknownKinds'
  | 'inputKeptTick'
  | 'applyEvent'
  | 'backfillOnInterrupt'
  | 'loadEarlier'
  | 'loadEarlierAll'
> {
  return {
    events: [],
    deltas: {},
    thinkSpans: {},
    eventsDropped: 0,
    earlierLoading: false,
    earlierExhausted: false,
    metrics: emptyMetrics(),
    unknownKinds: {},
    // 中断回填让位提示 tick（批E2）：输入框已有非空草稿时回填让位，bump 此计数驱动
    // App 弹「已保留你的输入」提示。只增不减的全局通知计数（reconnectTick 同款先例），
    // 不随会话切换重置——消费方按「值变化」边沿触发，与绝对值无关。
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
          refetchDetail(set, get);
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
          if (ev.type !== 'approval_requested') refetchDetail(set, get);
          break;
        }
        case 'step_started':
        case 'step_finished':
          refetchDetail(set, get);
          break;
        case 'session_paused':
        case 'session_resumed':
          // 工作流暂停/继续（#28）：状态位权威源是详情，事件到达即回拉（他端操作也能
          // 让本端按钮态跟着变）。
          refetchDetail(set, get);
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
          refetchDetail(set, get);
          break;
        case 'turn_ended':
          // 轮收口即刷新排队面（批E1 fix）：后端在本轮认领下一轮时消费全队列——
          // drain 掉的条目当场从气泡消失，队列气泡永远贴着后端事实。**不自动 promote**：
          // 后端 PromoteSessionInput 守卫 status='running'，前端无合法自动续跑时机
          //（详见 ./queue 排队域内部件注释）。事件→状态翻译仍在 applyEvent 单源内，不外溢。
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
}
