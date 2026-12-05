// 会话域 store 的状态切片类型（批H2 拆分）：SessionState 全量接口自 sessionStore.ts
// 原样迁入（逐字段逐注释未动），对外仍由 store/sessionStore 入口 re-export 面保持
// `useSessionStore` 单一消费面，本文件只服务 ./session 内部各分域文件。
import type { StoreApi } from 'zustand';
import type {
  ApprovalView,
  QueueItemView,
  SessionSnapshotView,
  SessionSummaryView,
  SessionView,
  StepView,
} from '../../types/api';
import type { ReportView } from '../../api/reports';
import type { UsageTally, WireEvent } from '../../types/domain';
import type { MetricsState } from '../../runtime/projections';
import type { DeltaBucket, ThinkSpan } from '../../runtime/projections/thought';

export interface SessionState {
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
  editQueue(sid: string, inputID: number, text: string, steer: boolean): Promise<void>;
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

// 分域切片工厂的参数类型：与 create<SessionState> 初始化器收到的 set/get 同型
//（zustand StoreApi 的 setState/getState）——各分域文件以工厂函数收参闭合，
// 行为与原「单文件闭包捕获 set/get」完全一致。
export type SessionSet = StoreApi<SessionState>['setState'];
export type SessionGet = StoreApi<SessionState>['getState'];
