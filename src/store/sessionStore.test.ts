// sessionStore.applyEvent 直测：事件追加与去重 / llm_usage 账本增量累计 / 事件窗口上限 /
// REST 详情与 SSE 回放的用量竞态（服务端汇总与事件账本分账，展示取 max 不相加）。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as reportsApi from '../api/reports';
import * as sessionsApi from '../api/sessions';
import * as approvalsApi from '../api/approvals';
import { ApiError } from '../api/client';
import { liveReportText, useSessionStore } from './sessionStore';
import { useComposerDraftStore } from './composerDraftStore';
import { readDraft, writeDraft } from '../utils/composerDraft';
import { displayUsage, sessionUsageTally } from '../utils/usage';
import { emptyMetrics } from '../runtime/projections';
import type { ApprovalView, QueueItemView, SessionDetailView, SessionSummaryView, SessionView } from '../types/api';
import type { WireEvent } from '../types/domain';

vi.mock('../api/sessions', () => ({
  getSession: vi.fn(),
  listSessions: vi.fn(),
  listSessionQueue: vi.fn(),
  deleteQueueItem: vi.fn(),
  promoteQueueItem: vi.fn(),
  // 终态详情回包触发已读打点（批六四八）：异步链断言面用不到，桩成静默成功防未处理拒绝
  markSessionRead: vi.fn(async () => undefined),
}));

vi.mock('../api/reports', () => ({
  getCaseReport: vi.fn(),
}));

vi.mock('../api/approvals', () => ({
  getApproval: vi.fn(),
}));

function ev(init: Partial<WireEvent> & { id: number; type: string }): WireEvent {
  return { level: 'info', session_id: 's1', occurred_at: '2026-01-01T00:00:00Z', ...init };
}

function detail(over: Partial<SessionView>): SessionDetailView {
  return {
    session: {
      session_id: 's1', case_id: 'c1', owner: '', entry: '', host: '', status: 'running',
      current_step: '', title: '', final_report: '', trace_id: '',
      prompt_tokens: 0, completion_tokens: 0, llm_calls: 0, cost_usd: 0,
      pinned_expert: '', policy_mode: '', thinking: '', auto_continues: 0,
      goal_status: '', goal_iteration: 0, cluster: '', goal_next_action: '',
      memory_summary: '', memory_pendings: 0, conv_mode: '', custom_instruction: '',
      target_pending: false, pending_question: '', pending_options: '',
      ...over,
    },
    steps: [],
  };
}

function reset(): void {
  useSessionStore.setState({
    selectedId: 's1',
    session: null,
    steps: [],
    events: [],
    approvals: {},
    report: null,
    reportDeltas: null,
    connected: false,
    detailError: false,
    awaitingReply: false,
    metrics: emptyMetrics(),
    serverUsage: null,
    unknownKinds: {},
    reportView: 'full',
    eventsDropped: 0,
  });
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('sessionStore.applyEvent', () => {
  it('事件尾部追加，llm_usage 同帧增量累计账本', () => {
    reset();
    const s = useSessionStore.getState();
    s.applyEvent(ev({ id: 1, type: 'reasoning', payload: { agent: 'a', text: '想一下' } }));
    s.applyEvent(ev({ id: 2, type: 'llm_usage', payload: { agent: 'a', prompt_tokens: 100, completion_tokens: 10, cost_usd: 0.001 } }));
    const st = useSessionStore.getState();
    expect(st.events.map((e) => e.id)).toEqual([1, 2]);
    expect(st.metrics.usage.llmCalls).toBe(1);
    expect(st.metrics.usage.promptTokens).toBe(100);
    expect(st.metrics.usage.costUsd).toBeCloseTo(0.001, 10);
    expect(st.metrics.usage.byAgent['a']).toEqual({ prompt: 100, completion: 10, calls: 1, cached: 0, reasoning: 0, costUsd: 0.001, unpricedCalls: 0 });
  });

  it('重复帧幂等：事件不重复入列，账本不重复计费', () => {
    reset();
    const s = useSessionStore.getState();
    const e = ev({ id: 7, type: 'llm_usage', payload: { agent: 'a', prompt_tokens: 50, completion_tokens: 5 } });
    s.applyEvent(e);
    s.applyEvent(e); // SSE 重连回放同帧
    const st = useSessionStore.getState();
    expect(st.events).toHaveLength(1);
    expect(st.metrics.usage.llmCalls).toBe(1);
    expect(st.metrics.usage.promptTokens).toBe(50);
  });

  it('事件窗口上限：超出 MAX_EVENTS 丢最老事件，账本累计不受影响', () => {
    reset();
    // 上限常量未导出，以行为验证——灌 1200 条，事件数收敛且账本记满 1200 次
    const s = useSessionStore.getState();
    for (let i = 1; i <= 1200; i++) {
      s.applyEvent(ev({ id: i, type: 'llm_usage', payload: { agent: 'a', prompt_tokens: 1, completion_tokens: 0 } }));
    }
    const st = useSessionStore.getState();
    expect(st.events.length).toBeLessThanOrEqual(1000);
    expect(st.events[0].id).toBeGreaterThan(1); // 最老的已被挤掉
    expect(st.metrics.usage.llmCalls).toBe(1200); // 账本与事件窗口解耦
    expect(st.metrics.usage.promptTokens).toBe(1200);
  });

  it('窗口截断豁免轮次锚点：user_input/session_created 不随头部裁剪丢失（多轮气泡依赖）', () => {
    reset();
    const s = useSessionStore.getState();
    // 第 1 轮锚点 + 大量观测事件把它挤到窗口外
    s.applyEvent(ev({ id: 1, type: 'user_input', payload: { text: '第一轮提问' } }));
    s.applyEvent(ev({ id: 2, type: 'session_created', payload: { entry: 'incident' } }));
    for (let i = 3; i <= 1200; i++) {
      s.applyEvent(ev({ id: i, type: 'tool_result', payload: { result: 'x' } }));
    }
    const st = useSessionStore.getState();
    const anchors = st.events.filter((e) => e.type === 'user_input' || e.type === 'session_created');
    expect(anchors.map((e) => e.id)).toEqual([1, 2]); // 被裁段的锚点保序保留
    expect(st.events.some((e) => e.id === 3)).toBe(false); // 普通事件仍正常裁剪
    expect(st.events.length).toBeLessThanOrEqual(1000 + anchors.length);
  });

  it('截断计数透出（二百二十二诚实性）：eventsDropped 只计真实离窗帧，锚点重拼不多计；切会话清零', () => {
    reset();
    const s = useSessionStore.getState();
    for (let i = 1; i <= 1200; i++) {
      s.applyEvent(ev({ id: i, type: 'tool_result', payload: { result: 'x' } }));
    }
    const st = useSessionStore.getState();
    // 无锚点豁免：窗长 1000，累计 1200 → 恰好 200 条真被裁
    expect(st.eventsDropped).toBe(200);
    expect(st.events.length).toBe(1000);
    // 锚点被裁段反复重拼：重拼回窗≠丢弃，不重复累计
    reset();
    const s2 = useSessionStore.getState();
    s2.applyEvent(ev({ id: 1, type: 'user_input', payload: { text: '锚点' } }));
    for (let i = 2; i <= 1100; i++) {
      s2.applyEvent(ev({ id: i, type: 'tool_result', payload: { result: 'x' } }));
    }
    const st2 = useSessionStore.getState();
    expect(st2.events.some((e) => e.id === 1)).toBe(true); // 锚点在窗内（重拼保序）
    expect(st2.eventsDropped).toBe(1100 - st2.events.length); // 累计收到-窗内现存
    // 切会话清零（clearSelected：同款重置语义，selectSession 会触发未打桩的详情拉取）
    s2.clearSelected();
    expect(useSessionStore.getState().eventsDropped).toBe(0);
  });

  it('applyEvent 会话守卫：非当前选中会话的事件帧整帧丢弃（切会话瞬间旧帧晚到不串台）', () => {
    reset();
    const s = useSessionStore.getState();
    s.applyEvent(ev({ id: 1, type: 'user_input', payload: { text: '本会话' } }));
    s.applyEvent({ id: 2, type: 'user_input', level: 'info', session_id: 'OTHER', occurred_at: '2026-01-01T00:00:00Z', payload: { text: '别会话' } });
    const st = useSessionStore.getState();
    expect(st.events).toHaveLength(1);
    expect(st.events[0].id).toBe(1);
  });

  it('用量竞态回归：REST 详情先并入服务端汇总，SSE 全量回放不得再叠一遍（实弹 2× 翻倍）', async () => {
    vi.mocked(sessionsApi.getSession).mockResolvedValue(
      detail({ prompt_tokens: 25600, completion_tokens: 400, llm_calls: 16, cost_usd: 0.03 }),
    );
    reset();
    await useSessionStore.getState().selectSession('s1');
    await flushMicrotasks(); // 详情回包 → serverUsage 采纳服务端汇总

    // SSE 从 after=0 全量回放 16 条 llm_usage（打开已结束会话的固定路径）
    const s = useSessionStore.getState();
    for (let i = 1; i <= 16; i++) {
      s.applyEvent(ev({ id: i, type: 'llm_usage', payload: { agent: 'a', prompt_tokens: 1600, completion_tokens: 25 } }));
    }
    const st = useSessionStore.getState();
    expect(st.serverUsage?.llmCalls).toBe(16); // 服务端账本独立存在
    expect(st.metrics.usage.llmCalls).toBe(16); // 事件账本只记事件本身，不得叠上服务端汇总
    const shown = displayUsage(st.metrics.usage, st.serverUsage);
    expect(shown.llmCalls).toBe(16); // TokenBar 展示值：修复前为 32
    expect(shown.promptTokens).toBe(25600);
  });

  it('切换会话重置双账本', async () => {
    vi.mocked(sessionsApi.getSession).mockResolvedValue(
      detail({ prompt_tokens: 100, completion_tokens: 10, llm_calls: 1 }),
    );
    reset();
    useSessionStore.setState({
      metrics: { usage: sessionUsageTally(detail({}).session), latencyMs: 0 },
      serverUsage: sessionUsageTally(detail({}).session),
    });
    await useSessionStore.getState().selectSession('s2'); // 真切换（同 id 走幂等分支不重置）
    await flushMicrotasks();
    const st = useSessionStore.getState();
    expect(st.metrics.usage.llmCalls).toBe(0); // 事件账本清空后由回放重建
    expect(st.serverUsage?.llmCalls).toBe(1); // 服务端账本来自新详情
  });
});

// 同 id 重选幂等（sess-1030 实弹）：深链 mount/StrictMode 双击效、侧栏重点击、openSession
// 回跳都会对当前会话再打一发 selectSession。若按切换处理：connected 被踩 false 而
// useSessionEvents 依赖（sessionID/reconnectTick）不变不重连 → 芯片永卡「连接断开 ·
// 立即重连」（SSE 流仍在推，连接态与真实连接矛盾，reconnectCount 归零无重试痕迹）；
// 事件窗被清且游标不重放 → 时间线静默丢帧。
describe('sessionStore 同 id 重选幂等', () => {
  it('同 id 重选不重置连接态/事件账本/报告，仅重拉详情', async () => {
    vi.mocked(sessionsApi.getSession).mockResolvedValue(detail({}));
    reset();
    useSessionStore.setState({
      connected: true,
      events: [ev({ id: 5, type: 'user_input', payload: { text: 'x' } })],
      report: '旧报告',
    });
    useSessionStore.getState().selectSession('s1'); // reset 已选 s1：同 id 重入
    const st = useSessionStore.getState();
    expect(st.connected).toBe(true); // 修复前 false → 芯片永卡断开（判据主量）
    expect(st.events.map((e) => e.id)).toEqual([5]); // 事件窗不清（清了游标不重放=永久丢）
    expect(st.report).toBe('旧报告'); // 报告不清（防「正在生成…」占位闪现）
    await flushMicrotasks();
    expect(useSessionStore.getState().session?.session_id).toBe('s1'); // 详情仍重拉（幂等≠死锁）
  });

  it('同 id 重选在详情失败态下等价 retryDetail：同步清错并重拉', async () => {
    vi.mocked(sessionsApi.getSession).mockRejectedValueOnce(new Error('server down'));
    reset();
    useSessionStore.getState().selectSession('s1');
    await flushMicrotasks();
    expect(useSessionStore.getState().detailError).toBe(true);

    vi.mocked(sessionsApi.getSession).mockResolvedValueOnce(detail({}));
    useSessionStore.getState().selectSession('s1'); // 同 id 重入=重试语义
    expect(useSessionStore.getState().detailError).toBe(false); // 同步清错（既有契约）
    await flushMicrotasks();
    expect(useSessionStore.getState().session?.session_id).toBe('s1');
  });

  it('换会话仍全量重置：连接态/事件窗/报告清空', async () => {
    vi.mocked(sessionsApi.getSession).mockResolvedValue(detail({}));
    reset();
    useSessionStore.setState({
      connected: true,
      events: [ev({ id: 5, type: 'user_input', payload: { text: 'x' } })],
      report: '旧报告',
    });
    useSessionStore.getState().selectSession('s2');
    const st = useSessionStore.getState();
    expect(st.connected).toBe(false);
    expect(st.events).toEqual([]);
    expect(st.report).toBeNull();
  });
});

describe('sessionStore 详情拉取失败态', () => {
  it('详情拉取失败落 detailError，重试成功清除（修复前永远转圈无出口）', async () => {
    vi.mocked(sessionsApi.getSession).mockRejectedValueOnce(new Error('server down'));
    reset();
    useSessionStore.getState().selectSession('s1');
    await flushMicrotasks();
    expect(useSessionStore.getState().detailError).toBe(true);
    expect(useSessionStore.getState().session).toBeNull();

    vi.mocked(sessionsApi.getSession).mockResolvedValueOnce(detail({}));
    useSessionStore.getState().retryDetail();
    await flushMicrotasks();
    const st = useSessionStore.getState();
    expect(st.detailError).toBe(false);
    expect(st.session?.session_id).toBe('s1');
  });

  it('切换会话重置错误态：上一会话的失败不污染下一个', async () => {
    vi.mocked(sessionsApi.getSession).mockRejectedValueOnce(new Error('server down'));
    reset();
    useSessionStore.getState().selectSession('s1');
    await flushMicrotasks();
    expect(useSessionStore.getState().detailError).toBe(true);

    vi.mocked(sessionsApi.getSession).mockResolvedValueOnce(detail({}));
    useSessionStore.getState().selectSession('s1');
    expect(useSessionStore.getState().detailError).toBe(false);
    await flushMicrotasks();
  });
});

describe('sessionStore 等待响应态', () => {
  it('beginAwaitReply 置等待态并重拉详情（状态翻 created），session_created 到达解除', async () => {
    vi.mocked(sessionsApi.getSession).mockResolvedValue(detail({ status: 'created' }));
    reset();
    useSessionStore.getState().beginAwaitReply();
    expect(useSessionStore.getState().awaitingReply).toBe(true);
    await new Promise((r) => setTimeout(r, 260)); // refetchDetail 200ms 去抖
    expect(useSessionStore.getState().session?.status).toBe('created');

    useSessionStore.getState().applyEvent(ev({ id: 10, type: 'session_created', payload: {} }));
    expect(useSessionStore.getState().awaitingReply).toBe(false);
  });

  it('切换会话复位等待态', async () => {
    reset();
    useSessionStore.setState({ awaitingReply: true });
    vi.mocked(sessionsApi.getSession).mockResolvedValue(detail({}));
    useSessionStore.getState().selectSession('s2'); // 真切换（同 id 幂等不复位，深链双发不误清等待态）
    expect(useSessionStore.getState().awaitingReply).toBe(false);
  });
});

describe('sessionStore 接管轮终局防闪烁', () => {
  it('steered 终局不重拉详情（避免 cancelled 闪烁）；普通终局重拉', async () => {
    reset();
    vi.mocked(sessionsApi.getSession).mockResolvedValue(detail({ status: 'running' }));
    const before = vi.mocked(sessionsApi.getSession).mock.calls.length;
    useSessionStore.getState().applyEvent(ev({ id: 1, type: 'session_finished', payload: { status: 'cancelled', steered: true, continued: true } }));
    await new Promise((r) => setTimeout(r, 260)); // refetchDetail 200ms 去抖
    expect(vi.mocked(sessionsApi.getSession).mock.calls.length).toBe(before);
    useSessionStore.getState().applyEvent(ev({ id: 2, type: 'session_finished', payload: { status: 'cancelled' } }));
    await new Promise((r) => setTimeout(r, 260));
    expect(vi.mocked(sessionsApi.getSession).mock.calls.length).toBeGreaterThan(before);
  });
});

describe('sessionStore 报告增量流（SSE 真打字机）', () => {
  it('report_delta 按 seq 归并拼接，乱序到达不碎；非法 seq/缺 text 帧丢弃', () => {
    reset();
    useSessionStore.setState({ reportDeltas: null });
    const apply = (id: number, payload: Record<string, unknown>) =>
      useSessionStore.getState().applyEvent(ev({ id, type: 'report_delta', payload }));
    apply(10, { seq: 2, total: 3, text: '第二节' });
    apply(11, { seq: 1, total: 3, text: '第一节' });
    apply(12, { seq: 0, total: 3, text: '坏seq' }); // seq 非正整数
    apply(13, { seq: 3 }); // 缺 text
    const st = useSessionStore.getState();
    expect(liveReportText(st.reportDeltas)).toBe('第一节第二节');
    expect(liveReportText(null)).toBeNull();
  });

  it('权威报告到达（桶收口）后，迟到的 delta 不再入桶', () => {
    reset();
    useSessionStore.setState({ reportDeltas: { 1: 'a', 2: 'b' } });
    useSessionStore.setState({ report: 'ab', reportDeltas: null }); // fetchReport 成功分支同款收口
    useSessionStore.getState().applyEvent(ev({ id: 20, type: 'report_delta', payload: { seq: 3, total: 3, text: 'c' } }));
    expect(useSessionStore.getState().reportDeltas).toBeNull();
    expect(liveReportText(useSessionStore.getState().reportDeltas)).toBeNull();
  });

  it('session_created 新一轮作废实况报告桶（与 report 作废同刻）', () => {
    reset();
    useSessionStore.setState({ report: '旧报告', reportDeltas: { 1: '旧' } });
    useSessionStore.getState().applyEvent(ev({ id: 30, type: 'session_created' }));
    const st = useSessionStore.getState();
    expect(st.report).toBeNull();
    expect(st.reportDeltas).toBeNull();
  });
});

describe('sessionStore.setReportView', () => {
  it('档位切换按当前 succeeded 会话重拉（view 参数随档），新档到达才覆盖旧文', async () => {
    reset();
    vi.mocked(reportsApi.getCaseReport).mockResolvedValue('完整档文本');
    useSessionStore.setState({
      session: detail({ status: 'succeeded', case_id: 'c1' }).session,
      report: '完整档文本',
      reportView: 'full',
    });
    vi.mocked(reportsApi.getCaseReport).mockResolvedValue('摘要档文本');
    useSessionStore.getState().setReportView('summary');
    // 旧文原地保留：拉取在途时 report 不被清空（防「正在生成…」占位闪现）
    expect(useSessionStore.getState().report).toBe('完整档文本');
    await flushMicrotasks();
    const st = useSessionStore.getState();
    expect(st.reportView).toBe('summary');
    expect(st.report).toBe('摘要档文本');
    expect(vi.mocked(reportsApi.getCaseReport)).toHaveBeenLastCalledWith('c1', 'summary');
  });

  it('同档幂等不重拉；非 succeeded 会话不拉（无报告可分档）', async () => {
    reset();
    useSessionStore.setState({
      session: detail({ status: 'running', case_id: 'c1' }).session,
      reportView: 'full',
    });
    useSessionStore.getState().setReportView('full');
    expect(vi.mocked(reportsApi.getCaseReport)).not.toHaveBeenCalled();
    useSessionStore.getState().setReportView('summary');
    await flushMicrotasks();
    expect(vi.mocked(reportsApi.getCaseReport)).not.toHaveBeenCalled();
  });
});

describe('sessionStore.hydrateSnapshot 与未知桶（P2）', () => {
  const approval = (id: string, status = 'pending'): ApprovalView =>
    ({
      approval_id: id, case_id: 'c1', status, request_type: 'kill', risk_level: 1,
      decision_note: '', session_id: 's1', llm_risk_assessment: '', plan_report: '',
      expires_at: '2026-01-01T00:10:00Z', decided_by: '', created_at: '2026-01-01T00:00:00Z',
    }) as ApprovalView;

  const snap = (lastId: number, approvals: ApprovalView[] = []) => ({
    session: detail({ prompt_tokens: 30, llm_calls: 2 }).session,
    steps: [],
    approvals,
    last_event_id: lastId,
  });

  it('水合：审批直出、事件窗清空、未知桶清空、服务端账本按快照记账', () => {
    reset();
    useSessionStore.setState({ events: [ev({ id: 5, type: 'step_started' })], unknownKinds: { weird: 2 } });
    useSessionStore.getState().hydrateSnapshot(snap(42, [approval('ap-1')]));
    const st = useSessionStore.getState();
    expect(Object.keys(st.approvals)).toEqual(['ap-1']);
    // 旧回放窗口必须清空：快照给的是「此刻事实」，合并会出「同一轮两份」
    expect(st.events).toEqual([]);
    expect(st.unknownKinds).toEqual({});
    expect(st.serverUsage?.llmCalls).toBe(2);
    expect(st.selectedId).toBe('s1');
  });

  it('未知桶按 kind 聚合计数；词表内但未迁载荷的类型不算未知', () => {
    reset();
    const s = useSessionStore.getState();
    s.applyEvent(ev({ id: 1, type: 'brand_new_thing' }));
    s.applyEvent(ev({ id: 2, type: 'brand_new_thing' }));
    s.applyEvent(ev({ id: 3, type: 'brand_new_thing' }));
    // step_started 在词表（kinds.go 单源）里，只是 P1 没迁载荷 ⇒ **不得**进未知桶
    s.applyEvent(ev({ id: 4, type: 'step_started' }));
    expect(useSessionStore.getState().unknownKinds).toEqual({ brand_new_thing: 3 });
  });

  it('水合已带的审批单：approval_requested 不再拉；状态变化事件仍要拉', () => {
    reset();
    const getApproval = vi.mocked(approvalsApi.getApproval);
    getApproval.mockClear();
    getApproval.mockResolvedValue(approval('ap-1'));
    useSessionStore.getState().hydrateSnapshot(snap(42, [approval('ap-1')]));
    const s = useSessionStore.getState();
    s.applyEvent(ev({ id: 10, type: 'approval_requested', payload: { approval_id: 'ap-1' } }));
    expect(getApproval).not.toHaveBeenCalled();
    // decided 是**状态变化**，快照里的 pending 不可复用
    s.applyEvent(ev({ id: 11, type: 'approval_decided', payload: { approval_id: 'ap-1' } }));
    expect(getApproval).toHaveBeenCalledWith('ap-1');
  });
});

// ── 会话列表 keyset 分页（批B3）──
// B1/B2 把 GET /sessions 换成 {items, next_cursor} 信封（next_cursor=''=已尽）。
// M-3 纪律：team/可见性过滤下「items:[] + 非空 next_cursor」是合法形态——判尽判据
// 只认游标空串，禁止以 items 长度判定。
describe('sessionStore 会话列表 keyset 分页（批B3）', () => {
  const row = (id: string): SessionSummaryView => ({
    session_id: id,
    case_id: `c-${id}`,
    status: 'succeeded',
    title: id,
    prompt_tokens: 0,
    completion_tokens: 0,
    llm_calls: 0,
    cost_usd: 0,
    host: '',
    updated_at: '2026-12-01T00:00:00Z',
    cluster: '',
    target_pending: false,
  });

  function resetList(): void {
    useSessionStore.setState({ sessions: [], sessionsNextCursor: '', sessionsLoadingMore: false, listFailCount: 0 });
    vi.mocked(sessionsApi.listSessions).mockReset();
  }

  it('refreshSessions 消费新信封：列表取 r.items，游标落 sessionsNextCursor', async () => {
    resetList();
    vi.mocked(sessionsApi.listSessions).mockResolvedValue({ items: [row('a'), row('b')], next_cursor: 'cur-1' });
    useSessionStore.getState().refreshSessions();
    await flushMicrotasks();
    const st = useSessionStore.getState();
    expect(st.sessions.map((s) => s.session_id)).toEqual(['a', 'b']);
    expect(st.sessionsNextCursor).toBe('cur-1');
    expect(st.listFailCount).toBe(0);
  });

  it('loadMoreSessions 以游标续拉、按 session_id 去重追加（重叠页不双列）', async () => {
    resetList();
    vi.mocked(sessionsApi.listSessions)
      .mockResolvedValueOnce({ items: [row('a'), row('b')], next_cursor: 'cur-1' })
      .mockResolvedValueOnce({ items: [row('b'), row('c')], next_cursor: 'cur-2' }); // b 重叠=窗口漂移常态
    useSessionStore.getState().refreshSessions();
    await flushMicrotasks();
    await useSessionStore.getState().loadMoreSessions();
    expect(vi.mocked(sessionsApi.listSessions)).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: 'cur-1', limit: expect.any(Number) }),
    );
    expect(useSessionStore.getState().sessions.map((s) => s.session_id)).toEqual(['a', 'b', 'c']);
    expect(useSessionStore.getState().sessionsNextCursor).toBe('cur-2');
    expect(useSessionStore.getState().sessionsLoadingMore).toBe(false);
  });

  it('M-3 判尽判据=游标空串：首页 items:[] + 非空游标不判尽，续拉照常取到数据', async () => {
    resetList();
    vi.mocked(sessionsApi.listSessions)
      .mockResolvedValueOnce({ items: [], next_cursor: 'cur-1' }) // team 过滤后的合法空首页
      .mockResolvedValueOnce({ items: [row('late')], next_cursor: '' });
    useSessionStore.getState().refreshSessions();
    await flushMicrotasks();
    expect(useSessionStore.getState().sessionsNextCursor).toBe('cur-1');
    await useSessionStore.getState().loadMoreSessions();
    const st = useSessionStore.getState();
    expect(st.sessions.map((s) => s.session_id)).toEqual(['late']);
    expect(st.sessionsNextCursor).toBe('');
  });

  it("游标已尽（''）：loadMoreSessions 直接短路不再发请求", async () => {
    resetList();
    useSessionStore.setState({ sessions: [row('a')], sessionsNextCursor: '' });
    await useSessionStore.getState().loadMoreSessions();
    expect(vi.mocked(sessionsApi.listSessions)).not.toHaveBeenCalled();
  });

  it('续拉失败不判尽、loading 复位可重试；进行中并发调用短路', async () => {
    resetList();
    vi.mocked(sessionsApi.listSessions)
      .mockResolvedValueOnce({ items: [row('a')], next_cursor: 'cur-1' })
      .mockRejectedValueOnce(new Error('host thrash'));
    useSessionStore.getState().refreshSessions();
    await flushMicrotasks();
    const first = useSessionStore.getState().loadMoreSessions();
    const second = useSessionStore.getState().loadMoreSessions(); // 并发第二发：短路不发请求
    await Promise.all([first, second]);
    expect(useSessionStore.getState().sessionsNextCursor).toBe('cur-1'); // 失败不判尽
    expect(useSessionStore.getState().sessionsLoadingMore).toBe(false);
    expect(vi.mocked(sessionsApi.listSessions)).toHaveBeenCalledTimes(2); // 首页+首次续拉，并发不发
    // 失败后可重试成功
    vi.mocked(sessionsApi.listSessions).mockResolvedValueOnce({ items: [row('b')], next_cursor: '' });
    await useSessionStore.getState().loadMoreSessions();
    expect(useSessionStore.getState().sessions.map((s) => s.session_id)).toEqual(['a', 'b']);
  });

  it('轮询不回缩：refresh 保留已「加载更多」补出的更早行（去重合并），已判尽态不复活游标', async () => {
    resetList();
    vi.mocked(sessionsApi.listSessions)
      .mockResolvedValueOnce({ items: [row('a'), row('b')], next_cursor: 'cur-1' })
      .mockResolvedValueOnce({ items: [row('c')], next_cursor: '' }) // 续拉到尽
      .mockResolvedValueOnce({ items: [row('a'), row('new')], next_cursor: 'cur-fresh' }); // 10s 轮询回首页
    useSessionStore.getState().refreshSessions();
    await flushMicrotasks();
    await useSessionStore.getState().loadMoreSessions();
    expect(useSessionStore.getState().sessions.map((s) => s.session_id)).toEqual(['a', 'b', 'c']);
    useSessionStore.getState().refreshSessions(); // 轮询：若整表替换则 c/b 被冲掉、按钮复活
    await flushMicrotasks();
    const st = useSessionStore.getState();
    expect(st.sessions.map((s) => s.session_id)).toEqual(['a', 'new', 'b', 'c']); // 首页在前、更早行保尾
    expect(st.sessionsNextCursor).toBe(''); // 已判尽不因轮询复活「加载更多」
  });
});

// ── 排队消息交互面（批E1）──
// queue API 接线（listSessionQueue/deleteQueueItem/promoteQueueItem 已在 api/sessions，
// 此前零消费）+ turn_ended 即刷排队面：后端在本轮认领下一轮时消费全队列（自动消费是
// 后端合同），前端只做可见面。**不做前端自动 promote**（E1 首版做过，评审 C-1 撤销）：
// 后端 PromoteSessionInput repo 层守卫 status='running'（repo_session_input.go:206-209），
// 终态 promote 必回 4090，且「终态+队列滞留」稳态后端不存在——自动续跑要么必败要么在
// 过期竞态窗口误杀新轮。手动「提前执行」（running 下真实可用）合同：promoteQueue 失败
// 原样上抛、排队面原地不动，提示分派在 QueueCard（isErrorCode 机器码通道）。
describe('sessionStore 排队域（批E1）', () => {
  const q1: QueueItemView = { input_id: 101, text: '第一条排队消息', takeover: false, created_at: '2026-01-01T00:00:00Z' };
  const q2: QueueItemView = { input_id: 102, text: '第二条排队消息', takeover: false, created_at: '2026-01-01T00:01:00Z' };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  // 排队域专用重置：在通用 reset 之上补 session 状态与排队切片初值
  function queueReset(status: string | null = 'succeeded'): void {
    reset();
    useSessionStore.setState({
      queueItems: [],
      queueLoading: false,
      queueError: false,
      session: status ? detail({ status }).session : null,
    });
  }

  it('loadQueue 消费 SessionQueueView.items 入状态', async () => {
    queueReset();
    vi.mocked(sessionsApi.listSessionQueue).mockResolvedValue({ session_id: 's1', items: [q1, q2] });
    await useSessionStore.getState().loadQueue('s1');
    const st = useSessionStore.getState();
    expect(st.queueItems).toEqual([q1, q2]);
    expect(st.queueLoading).toBe(false);
    expect(st.queueError).toBe(false);
  });

  it('loadQueue 失败落 queueError 显式降级，不打崩调用方', async () => {
    queueReset();
    vi.mocked(sessionsApi.listSessionQueue).mockRejectedValue(new Error('boom'));
    await expect(useSessionStore.getState().loadQueue('s1')).resolves.toBeUndefined();
    expect(useSessionStore.getState().queueError).toBe(true);
    expect(useSessionStore.getState().queueLoading).toBe(false);
  });

  it('promoteQueue 成功后重载排队面（首条已不在）', async () => {
    queueReset();
    useSessionStore.setState({ queueItems: [q1, q2] });
    vi.mocked(sessionsApi.promoteQueueItem).mockResolvedValue({ session_id: 's1', status: 'running', degraded: false });
    vi.mocked(sessionsApi.listSessionQueue).mockResolvedValue({ session_id: 's1', items: [q2] });
    await useSessionStore.getState().promoteQueue('s1', 101);
    expect(sessionsApi.promoteQueueItem).toHaveBeenCalledWith('s1', 101);
    expect(useSessionStore.getState().queueItems).toEqual([q2]);
  });

  it('removeQueue 撤回后条目消失（成功重载）', async () => {
    queueReset();
    useSessionStore.setState({ queueItems: [q1, q2] });
    vi.mocked(sessionsApi.deleteQueueItem).mockResolvedValue({ session_id: 's1', items: undefined as never });
    vi.mocked(sessionsApi.listSessionQueue).mockResolvedValue({ session_id: 's1', items: [q2] });
    await useSessionStore.getState().removeQueue('s1', 101);
    expect(sessionsApi.deleteQueueItem).toHaveBeenCalledWith('s1', 101);
    expect(useSessionStore.getState().queueItems).toEqual([q2]);
  });

  it('打开会话即拉排队面：已排队条目开箱可见（selectSession 接线）', async () => {
    queueReset();
    useSessionStore.setState({ selectedId: null, session: null });
    vi.mocked(sessionsApi.getSession).mockResolvedValue(detail({ status: 'running' }));
    vi.mocked(sessionsApi.listSessionQueue).mockResolvedValue({ session_id: 's1', items: [q1] });
    useSessionStore.getState().selectSession('s1');
    await flushMicrotasks();
    expect(sessionsApi.listSessionQueue).toHaveBeenCalledWith('s1');
    expect(useSessionStore.getState().queueItems).toEqual([q1]);
  });

  it('turn_ended 即刷排队面且不自动 promote（C-1：后端 running 守卫，前端无合法自动续跑时机）', async () => {
    vi.useFakeTimers();
    try {
      queueReset('succeeded');
      vi.mocked(sessionsApi.listSessionQueue).mockResolvedValue({ session_id: 's1', items: [q1, q2] });
      useSessionStore.getState().applyEvent(ev({ id: 10, type: 'turn_ended', payload: { status: 'succeeded', closed_by: 'loop' } }));
      expect(sessionsApi.listSessionQueue).toHaveBeenCalledTimes(1); // 轮收口即刷排队面（drain 掉的条目当场消失）
      // 过 drain 窗口也无定时器行为：自动消费是后端合同（认领下一轮消费全队列），
      // 前端 promote 必撞 running 守卫 4090——永不由事件驱动发出
      await vi.advanceTimersByTimeAsync(1500);
      expect(sessionsApi.promoteQueueItem).not.toHaveBeenCalled();
      expect(sessionsApi.listSessionQueue).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('重复 turn_ended 幂等无害：重复刷面（幂等 GET），永不触发 promote', () => {
    queueReset('succeeded');
    vi.mocked(sessionsApi.listSessionQueue).mockResolvedValue({ session_id: 's1', items: [q1] });
    const s = useSessionStore.getState();
    s.applyEvent(ev({ id: 10, type: 'turn_ended', payload: {} }));
    s.applyEvent(ev({ id: 11, type: 'turn_ended', payload: {} })); // SSE 重放/相邻轮重复帧
    expect(sessionsApi.listSessionQueue).toHaveBeenCalledTimes(2); // 每次轮收口都刷（幂等廉价）
    expect(sessionsApi.promoteQueueItem).not.toHaveBeenCalled();
  });

  it('promoteQueue 失败原样上抛且排队面原地保留（手动合同：分派提示在 QueueCard）', async () => {
    queueReset();
    useSessionStore.setState({ queueItems: [q1, q2] });
    vi.mocked(sessionsApi.promoteQueueItem).mockRejectedValue(
      new ApiError(4090, '条目不可执行（已消费/已移除，或会话不在编排中）', 'CONFLICT'),
    );
    await expect(useSessionStore.getState().promoteQueue('s1', 101)).rejects.toThrow(ApiError);
    // store 不吞不改：queueItems 原地保留（不误删未消失的条目），不触发回刷
    expect(useSessionStore.getState().queueItems).toEqual([q1, q2]);
    expect(sessionsApi.listSessionQueue).not.toHaveBeenCalled();
  });
});

// ── 中断回填（批E2）：取消/失败终态把当前轮末条 user 消息送回输入框 ──
// 链路（MCode「Esc 中断时消息回填输入框」范式）：Esc/停止 → onStop → cancelSession
// → SSE 终态事件 → applyEvent 终态分支 → backfillOnInterrupt → composerDraftStore
// 预填通道（seq+1 驱动既有 Composer effect，确认权在用户）。守卫面：succeeded 正常
// 终态不回填；输入框已有非空草稿不覆盖（只补「已保留你的输入」提示 tick）；同一终
// 态帧幂等（重放不重复回填）；接管轮（steered）不回填（onTakeover 已把文本带走）；
// 重开终态会话的回放路径（liveWatch=false）不回填。
describe('sessionStore 中断回填（批E2）', () => {
  // 各用例终态帧 id 错开：模块级幂等记录跨用例存活（同一文件进程内共享）
  let finishId = 900;

  // 本文件为 node 环境（无 localStorage）：中断回填的「已有草稿让位」判据走批次254
  // 持久化面，挂最小内存桩（get/set/remove 三语义足够）——不为纯 store 断言整文件换 jsdom。
  class MemStorage {
    private m = new Map<string, string>();
    getItem(k: string): string | null { return this.m.get(k) ?? null; }
    setItem(k: string, v: string): void { this.m.set(k, v); }
    removeItem(k: string): void { this.m.delete(k); }
  }
  if (typeof globalThis.localStorage === 'undefined') {
    (globalThis as unknown as { localStorage: unknown }).localStorage = new MemStorage();
  }

  // 一轮实况：用户输入在窗 + liveWatch（实况在场）+ 终态详情回包 mock
  function liveRound(status = 'cancelled'): void {
    reset();
    useSessionStore.setState({ liveWatch: true });
    vi.mocked(sessionsApi.getSession).mockResolvedValue(detail({ status }));
    vi.mocked(sessionsApi.listSessions).mockResolvedValue({ items: [], next_cursor: '' });
    useSessionStore.getState().applyEvent(ev({ id: 1, type: 'user_input', payload: { text: '帮我查主机A的磁盘占用' } }));
  }

  const finishFrame = (status: string, extra: Record<string, unknown> = {}): WireEvent =>
    ev({ id: ++finishId, type: 'session_finished', payload: { status, ...extra } });

  beforeEach(() => {
    vi.clearAllMocks();
    useComposerDraftStore.setState({ draft: '', seq: 0, source: null });
    localStorage.removeItem('bq-composer-draft:s1');
  });

  it('cancelled 终态：当前轮末条 user 消息入预填通道（seq+1 驱动 Composer 预填，来源标注 interrupt）', () => {
    liveRound();
    const seqBefore = useComposerDraftStore.getState().seq;
    useSessionStore.getState().applyEvent(finishFrame('cancelled'));
    const d = useComposerDraftStore.getState();
    expect(d.draft).toBe('帮我查主机A的磁盘占用');
    expect(d.seq).toBe(seqBefore + 1); // seq+1：同文本连续两次也能触发 Composer 既有 effect
    expect(d.source).toBe('interrupt');
  });

  it('failed 终态：同样回填末条 user 消息', () => {
    liveRound('failed');
    useSessionStore.getState().applyEvent(finishFrame('failed', { error: 'engine panic' }));
    expect(useComposerDraftStore.getState().draft).toBe('帮我查主机A的磁盘占用');
  });

  it('backfillOnInterrupt 返回是否回填：实况中断 true；无末条 user 消息（系统直发轮）false；终态帧非窗口尾 false', () => {
    liveRound();
    // 终态帧手工入窗（不经 applyEvent 的幂等记录），显式调用断言布尔合同
    useSessionStore.setState({
      events: [...useSessionStore.getState().events, ev({ id: ++finishId, type: 'session_finished', payload: { status: 'cancelled' } })],
    });
    expect(useSessionStore.getState().backfillOnInterrupt('s1')).toBe(true);
    // 空窗无 user 消息：automation 等系统直发轮不回填
    useSessionStore.setState({
      events: [ev({ id: ++finishId, type: 'session_finished', payload: { status: 'cancelled' } })],
      liveWatch: true,
    });
    expect(useSessionStore.getState().backfillOnInterrupt('s1')).toBe(false);
    // 终态帧不是窗口尾（后面还有新帧=历史轮次语义）：不回填
    useSessionStore.setState({
      events: [
        ev({ id: 1, type: 'user_input', payload: { text: '旧输入' } }),
        ev({ id: 2, type: 'session_finished', payload: { status: 'cancelled' } }),
        ev({ id: 3, type: 'session_created', payload: {} }),
      ],
      liveWatch: true,
    });
    expect(useSessionStore.getState().backfillOnInterrupt('s1')).toBe(false);
  });

  it('succeeded 正常终态与轮收口 turn_ended 不回填', () => {
    liveRound('succeeded');
    const s = useSessionStore.getState();
    s.applyEvent(ev({ id: 50, type: 'turn_ended', payload: { status: 'succeeded', closed_by: 'loop' } }));
    s.applyEvent(finishFrame('succeeded'));
    expect(useComposerDraftStore.getState().draft).toBe('');
    expect(useComposerDraftStore.getState().seq).toBe(0);
  });

  it('输入框已有非空草稿：不覆盖（宁窄勿吞），inputKeptTick+1 驱动「已保留你的输入」提示', () => {
    liveRound();
    writeDraft('s1', '正在补充的故障描述');
    const tickBefore = useSessionStore.getState().inputKeptTick;
    useSessionStore.getState().applyEvent(finishFrame('cancelled'));
    expect(useComposerDraftStore.getState().draft).toBe(''); // 预填通道未被占用=草稿未被覆盖
    expect(readDraft('s1')).toBe('正在补充的故障描述'); // 持久化草稿原样保留
    expect(useSessionStore.getState().inputKeptTick).toBe(tickBefore + 1);
  });

  it('同一终态帧幂等：applyEvent 重放同帧与直接重调 backfillOnInterrupt 均不重复回填', () => {
    liveRound();
    const frame = finishFrame('cancelled');
    const s = useSessionStore.getState();
    s.applyEvent(frame);
    s.applyEvent(frame); // SSE 重连重放同帧（事件 id 去重挡在 switch 之前）
    expect(useComposerDraftStore.getState().seq).toBe(1);
    // 直接重调（模拟切会话回来后窗内终态帧仍在）：幂等记录挡重复
    expect(useSessionStore.getState().backfillOnInterrupt('s1')).toBe(false);
    expect(useComposerDraftStore.getState().seq).toBe(1);
  });

  it('接管轮终局（steered）不回填：onTakeover 已把文本带走', () => {
    liveRound();
    useSessionStore.getState().applyEvent(finishFrame('cancelled', { steered: true, continued: true }));
    expect(useComposerDraftStore.getState().draft).toBe('');
    expect(useComposerDraftStore.getState().seq).toBe(0);
  });

  it('重开已取消会话的回放路径不回填（liveWatch=false：终态详情先到、事件后补）', () => {
    liveRound();
    useSessionStore.setState({ liveWatch: false }); // hydrateSnapshot/applyDetail 终态回包即翻 false
    useSessionStore.getState().applyEvent(finishFrame('cancelled'));
    expect(useComposerDraftStore.getState().draft).toBe('');
    expect(useComposerDraftStore.getState().seq).toBe(0);
  });

  it('空文本 user 消息（trim 后空）不回填；会话守卫：非选中会话不回填', () => {
    reset();
    useSessionStore.setState({ liveWatch: true });
    useSessionStore.getState().applyEvent(ev({ id: 1, type: 'user_input', payload: { text: '   ' } }));
    useSessionStore.setState({
      events: [...useSessionStore.getState().events, ev({ id: ++finishId, type: 'session_finished', payload: { status: 'cancelled' } })],
    });
    expect(useSessionStore.getState().backfillOnInterrupt('s1')).toBe(false);
    // 非选中会话（applyEvent 全帧守卫之外的双保险）
    expect(useSessionStore.getState().backfillOnInterrupt('OTHER')).toBe(false);
  });
});
