// 运行详情抽屉（frontend #6）：chain_node 事件 → 节点表；终态可重跑。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../utils/clipboard', () => ({ copyText: vi.fn(() => Promise.resolve()) }));

vi.mock('../../api/sessions', () => ({
  getSession: vi.fn(),
  listEventsBefore: vi.fn(),
  listSessionNodes: vi.fn(),
  listSessionNodeEvents: vi.fn(),
  getSessionNode: vi.fn(),
  rerunSessionNode: vi.fn(),
  pauseSession: vi.fn(),
  resumeSession: vi.fn(),
  cancelSession: vi.fn(),
  replaySession: vi.fn(async () => ({ session_id: 's-replay', case_id: 'c-replay', source_session_id: 's1' })),
}));

import { cancelSession, getSession, getSessionNode, listEventsBefore, listSessionNodeEvents, listSessionNodes, pauseSession, replaySession, rerunSessionNode } from '../../api/sessions';
import { copyText } from '../../utils/clipboard';
import { RunDetailDrawer, eventAgent, eventPreview, nodeDuration, nodeScopedEvents, parseNodeReport } from './RunDetailDrawer';

const ev = (id: number, payload: Record<string, unknown>, type = 'chain_node') => ({
  id,
  type,
  level: 'info',
  session_id: 's1',
  payload,
  occurred_at: '2026-12-05T01:00:00Z',
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

beforeEach(() => {
  // 产物清单是增强面：缺省空清单，单测只给需要节点的用例注入。
  vi.mocked(listSessionNodes).mockResolvedValue({ session_id: 's1', nodes: [] } as never);
});

describe('RunDetailDrawer', () => {
  it('渲染节点表：同 node_id 取最新状态；终态可重跑', async () => {
    vi.mocked(getSession).mockResolvedValue({
      session: {
        session_id: 's1', case_id: 'c1', status: 'succeeded', title: '磁盘巡检', host: 'h1',
        entry: 'chain', prompt_tokens: 10, completion_tokens: 5, llm_calls: 2, cost_usd: 0.01,
      },
      steps: [],
    } as never);
    vi.mocked(listEventsBefore).mockResolvedValue([
      ev(1, { node_id: 'n1', node_type: 'agent', status: 'succeeded' }),
      ev(2, { node_id: 'n2', node_type: 'approval', status: 'approved' }),
      ev(3, { node_id: 'n2', node_type: 'approval', status: 'rejected', approval_id: 'a1' }),
    ] as never);
    vi.mocked(rerunSessionNode).mockResolvedValue({} as never);

    render(
      <AntApp>
        <RunDetailDrawer open run={{ session_id: 's1' }} onClose={() => {}} />
      </AntApp>,
    );

    await waitFor(() => expect(screen.getByText('磁盘巡检')).toBeTruthy());
    expect(screen.getByText('n1')).toBeTruthy();
    expect(screen.getByText('n2')).toBeTruthy();
    // n2 最新状态=rejected（同 id 取最后一条）
    expect(screen.getByText('已驳回')).toBeTruthy();
    // 终态会话：重跑按钮可点
    const rerunButtons = screen.getAllByRole('button', { name: /重\s*跑/ });
    expect(rerunButtons.length).toBe(2);
    fireEvent.click(rerunButtons[0]);
    fireEvent.click(await screen.findByRole('button', { name: /重\s*开/ }));
    await waitFor(() => expect(rerunSessionNode).toHaveBeenCalledWith('s1', 'n1', 'reopen'));
  });

  it('节点重试：chain_node_retried 聚合为「重试 N 次」并保留最近错误', async () => {
    vi.mocked(getSession).mockResolvedValue({
      session: {
        session_id: 's1', case_id: 'c1', status: 'succeeded', title: '重试链', host: 'h1',
        entry: 'chain', prompt_tokens: 1, completion_tokens: 0, llm_calls: 1, cost_usd: 0,
      },
      steps: [],
    } as never);
    vi.mocked(listEventsBefore).mockResolvedValue([
      ev(1, { node_id: 'n1', node_type: 'agent', status: 'running' }),
      ev(2, { node_id: 'n1', attempt: 1, max_attempts: 2, error: 'ssh timeout' }, 'chain_node_retried'),
      ev(3, { node_id: 'n1', node_type: 'agent', status: 'succeeded' }),
    ] as never);
    render(
      <AntApp>
        <RunDetailDrawer open run={{ session_id: 's1' }} onClose={() => {}} />
      </AntApp>,
    );
    expect(await screen.findByText('1 次')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '检查' }));
    expect((await screen.findAllByText('重试')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/ssh timeout/).length).toBeGreaterThan(0);
  });

  it('运行中可暂停/取消（#28）：调 pause 与 cancel 端点', async () => {
    vi.mocked(getSession).mockResolvedValue({
      session: {
        session_id: 's1', case_id: 'c1', status: 'running', title: '运行中', host: '',
        entry: 'chain', prompt_tokens: 0, completion_tokens: 0, llm_calls: 0, cost_usd: 0,
      },
      steps: [],
    } as never);
    vi.mocked(listEventsBefore).mockResolvedValue([] as never);
    vi.mocked(pauseSession).mockResolvedValue({} as never);
    vi.mocked(cancelSession).mockResolvedValue({} as never);
    render(
      <AntApp>
        <RunDetailDrawer open run={{ session_id: 's1' }} onClose={() => {}} />
      </AntApp>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /暂\s*停/ }));
    await waitFor(() => expect(pauseSession).toHaveBeenCalledWith('s1'));
    fireEvent.click(screen.getByRole('button', { name: /取\s*消$/ }));
    fireEvent.click(await screen.findByRole('button', { name: /取消运行/ }));
    await waitFor(() => expect(cancelSession).toHaveBeenCalledWith('s1'));
  });

  it('历史运行回放：填覆盖输入 → 调 replay 并跳新会话（#19）', async () => {
    vi.mocked(getSession).mockResolvedValue({
      session: {
        session_id: 's1', case_id: 'c1', status: 'succeeded', title: '可回放', host: 'h1',
        entry: 'chain', prompt_tokens: 1, completion_tokens: 0, llm_calls: 1, cost_usd: 0,
      },
      steps: [],
    } as never);
    vi.mocked(listEventsBefore).mockResolvedValue([] as never);
    render(
      <AntApp>
        <RunDetailDrawer open run={{ session_id: 's1' }} onClose={() => {}} />
      </AntApp>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /回\s*放/ }));
    await waitFor(() => expect(screen.getByText('回放历史运行（当前配置）')).toBeTruthy());
    fireEvent.change(screen.getByPlaceholderText(/留空=使用源会话首条输入/), { target: { value: '换参数重跑' } });
    const replayBtns = screen.getAllByRole('button', { name: /^回\s*放$/ });
    fireEvent.click(replayBtns[replayBtns.length - 1]);
    await waitFor(() => expect(replaySession).toHaveBeenCalledWith('s1', '换参数重跑'));
  });

  it('无常节点事件显式提示（不假装无执行）', async () => {
    vi.mocked(getSession).mockResolvedValue({
      session: { session_id: 's1', case_id: 'c1', status: 'succeeded', title: '非链式', host: '' },
      steps: [],
    } as never);
    vi.mocked(listEventsBefore).mockResolvedValue([] as never);
    render(
      <AntApp>
        <RunDetailDrawer open run={{ session_id: 's1' }} onClose={() => {}} />
      </AntApp>,
    );
    expect(await screen.findByText('没有 chain_node 事件')).toBeTruthy();
  });

  it('长会话向前翻页：节点事件不在最近一页也能列出', async () => {
    vi.mocked(getSession).mockResolvedValue({
      session: { session_id: 's1', case_id: 'c1', status: 'succeeded', title: '长链', host: '' },
      steps: [],
    } as never);
    // 最近一页 500 条全是流式帧（无 chain_node）→ 必须继续向前翻页
    const filler = Array.from({ length: 500 }, (_, i) => ({
      id: 500 + i,
      type: 'text_delta',
      level: 'info',
      session_id: 's1',
      payload: { text: 'x' },
      occurred_at: '2026-12-05T01:00:00Z',
    }));
    vi.mocked(listEventsBefore)
      .mockResolvedValueOnce(filler as never)
      .mockResolvedValueOnce([
        ev(1, { node_id: 'n1', node_type: 'agent', status: 'succeeded' }),
        ev(2, { node_id: 'n2', node_type: 'approval', status: 'approved' }),
      ] as never);

    render(
      <AntApp>
        <RunDetailDrawer open run={{ session_id: 's1' }} onClose={() => {}} />
      </AntApp>,
    );

    await waitFor(() => expect(screen.getByText('n1')).toBeTruthy());
    expect(screen.getByText('n2')).toBeTruthy();
    expect(vi.mocked(listEventsBefore)).toHaveBeenNthCalledWith(1, 's1', Number.MAX_SAFE_INTEGER, 500);
    expect(vi.mocked(listEventsBefore)).toHaveBeenNthCalledWith(2, 's1', 500, 500);
    // 轨迹 tab：事件摘要行（LoopForge 运行详情同款）
    fireEvent.click(screen.getByRole('tab', { name: /轨迹/ }));
    expect((await screen.findAllByText('chain_node')).length).toBeGreaterThan(0);
  });
});

// 节点检查器（LoopForge 对标第二波）：产物报告分栏 + 无产物显式提示。
describe('RunDetailDrawer 节点检查器', () => {
  it('点「检查」拉单节点产物并按结论/证据渲染', async () => {
    vi.mocked(getSession).mockResolvedValue({
      session: { session_id: 's1', case_id: 'c1', status: 'succeeded', title: '磁盘巡检', host: 'h1' },
      steps: [],
    } as never);
    vi.mocked(listEventsBefore).mockResolvedValue([
      ev(1, { node_id: 'n1', node_type: 'agent', status: 'succeeded' }),
    ] as never);
    vi.mocked(listSessionNodes).mockResolvedValue({
      session_id: 's1',
      nodes: [{ node_id: 'n1', chain_slug: 'wf/x', ref: 'expert:io', status: 'succeeded', updated_at: '2026-12-05T01:00:00Z' }],
    } as never);
    vi.mocked(getSessionNode).mockResolvedValue({
      node_id: 'n1', chain_slug: 'wf/x', ref: 'expert:io', status: 'succeeded', updated_at: '2026-12-05T01:00:00Z',
      report: JSON.stringify({
        conclusion: '磁盘使用率 92%，需清理',
        symptom: '检测对象：/var',
        evidence: [{ tool: 'df', snippet: '/var 92%', interpretation: '接近阈值' }],
        recommendation: { steps: ['清理旧日志', '扩容'] },
        charts: [{ type: 'pie', title: '磁盘分布', items: [{ label: '/', value: 92 }, { label: '/var', value: 8 }] }],
      }),
    } as never);

    render(
      <AntApp>
        <RunDetailDrawer open run={{ session_id: 's1' }} onClose={() => {}} />
      </AntApp>,
    );
    await waitFor(() => expect(screen.getByText('n1')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /检\s*查/ }));
    await waitFor(() => expect(screen.getByText('磁盘使用率 92%，需清理')).toBeTruthy());
    expect(screen.getByText('/var 92%')).toBeTruthy();
    expect(screen.getByText('清理旧日志')).toBeTruthy();
    // 产物图表（LoopForge 节点产物）：与终报图表共用 ChartBlock 渲染链
    expect(screen.getByText('磁盘分布')).toBeTruthy();
    // 报告复制（产物交付面）：复制的是 report 原始 JSON
    fireEvent.click(screen.getByRole('button', { name: /复制 JSON/ }));
    await waitFor(() => expect(copyText).toHaveBeenCalled());
    expect(String(vi.mocked(copyText).mock.calls[0][0])).toContain('磁盘使用率');
    expect(vi.mocked(getSessionNode)).toHaveBeenCalledWith('s1', 'n1');
  });

  it('有事件区间时窗口模式走后端精确端点，并显示区间标识', async () => {
    vi.mocked(getSession).mockResolvedValue({
      session: { session_id: 's1', case_id: 'c1', status: 'succeeded', title: '区间', host: 'h1' },
      steps: [],
    } as never);
    vi.mocked(listEventsBefore).mockResolvedValue([
      ev(1, { node_id: 'n1', node_type: 'agent', status: 'succeeded' }),
    ] as never);
    vi.mocked(listSessionNodes).mockResolvedValue({
      session_id: 's1',
      nodes: [{ node_id: 'n1', chain_slug: 'wf/x', ref: 'expert:a', status: 'succeeded', updated_at: '2026-12-05T01:00:00Z' }],
    } as never);
    vi.mocked(getSessionNode).mockResolvedValue({
      node_id: 'n1', chain_slug: 'wf/x', ref: 'expert:a', status: 'succeeded', updated_at: '2026-12-05T01:00:00Z',
      event_id_start: 10, event_id_end: 20, report: JSON.stringify({ conclusion: 'c' }),
    } as never);
    vi.mocked(listSessionNodeEvents).mockResolvedValue([
      { id: 12, type: 'tool_result', level: 'info', session_id: 's1', payload: { text: 'remote-node-event' }, occurred_at: '2026-12-05T01:00:00Z' },
    ] as never);

    render(
      <AntApp>
        <RunDetailDrawer open run={{ session_id: 's1' }} onClose={() => {}} />
      </AntApp>,
    );
    await waitFor(() => expect(screen.getByText('n1')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /检\s*查/ }));
    await screen.findByText('产物报告');
    fireEvent.click(screen.getByRole('checkbox', { name: /含窗口活动/ }));
    await waitFor(() => expect(listSessionNodeEvents).toHaveBeenCalledWith('s1', 'n1', 0, 2000));
    expect(await screen.findByText('remote-node-event')).toBeTruthy();
    expect(screen.getByText(/后端精确区间 \[10, 20\]/)).toBeTruthy();
  });

  it('无产物节点：显式提示，不渲染空报告', async () => {
    vi.mocked(getSession).mockResolvedValue({
      session: { session_id: 's1', case_id: 'c1', status: 'succeeded', title: '审批链', host: '' },
      steps: [],
    } as never);
    vi.mocked(listEventsBefore).mockResolvedValue([
      ev(1, { node_id: 'gate', node_type: 'approval', status: 'approved' }),
    ] as never);
    vi.mocked(getSessionNode).mockRejectedValue(new Error('节点无持久产物'));

    render(
      <AntApp>
        <RunDetailDrawer open run={{ session_id: 's1' }} onClose={() => {}} />
      </AntApp>,
    );
    await waitFor(() => expect(screen.getByText('gate')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /检\s*查/ }));
    expect(await screen.findByText('该节点没有持久产物')).toBeTruthy();
  });

  it('parseNodeReport：坏 JSON/数组一律 null，合法对象出字段', () => {
    expect(parseNodeReport('')).toBeNull();
    expect(parseNodeReport('not-json')).toBeNull();
    expect(parseNodeReport('[1,2]')).toBeNull();
    expect(parseNodeReport('{"conclusion":"ok"}')?.conclusion).toBe('ok');
  });
});

describe('nodeDuration', () => {
  it('毫秒/秒/分钟三档且未知留白', () => {
    expect(nodeDuration('2026-12-05T01:00:00Z', '2026-12-05T01:00:00.500Z')).toBe('500ms');
    expect(nodeDuration('2026-12-05T01:00:00Z', '2026-12-05T01:00:01.500Z')).toBe('1.5s');
    expect(nodeDuration('2026-12-05T01:00:00Z', '2026-12-05T01:01:30Z')).toBe('1m30s');
    expect(nodeDuration('2026-12-05T01:00:00Z', '2026-12-05T01:00:00Z')).toBe('');
    expect(nodeDuration(undefined, '2026-12-05T01:00:00Z')).toBe('');
  });
});

// 节点事件归因：链级事件直接归属；窗口模式把节点生命周期内的过程事件也归入（近似）。
describe('nodeScopedEvents', () => {
  const e = (id: number, type: string, node?: string) => ({
    id,
    type,
    level: 'info',
    session_id: 's1',
    payload: node ? { node_id: node, status: 'running' } : { text: 't' },
    occurred_at: '2026-12-05T01:00:00Z',
  });
  const evs = [e(1, 'chain_node', 'n1'), e(2, 'text_delta'), e(3, 'tool_call'), e(4, 'chain_node', 'n1'), e(5, 'text_delta')] as never[];

  it('默认只回链级归属事件', () => {
    expect(nodeScopedEvents(evs, 'n1', false).map((x) => x.id)).toEqual([1, 4]);
  });
  it('窗口模式含区间内过程事件（流式 delta 除外），不含区间外', () => {
    expect(nodeScopedEvents(evs, 'n1', true).map((x) => x.id)).toEqual([1, 3, 4]);
  });
  it('无该节点事件时返回空（不制造假归因）', () => {
    expect(nodeScopedEvents(evs, 'n2', true)).toEqual([]);
  });
});

// 轨迹/当前活动（2026-12 对标 LoopForge 运行详情）：事件摘要与 agent 提取纯函数。
describe('eventPreview / eventAgent', () => {
  it('优先 text/message/tool/result，空白可跳过，超长截断', () => {
    expect(eventPreview({ type: 'x', payload: { text: '  hello  world ' } } as never)).toBe('hello world');
    expect(eventPreview({ type: 'x', payload: {} } as never)).toBe('');
    const long = 'a'.repeat(400);
    expect(eventPreview({ type: 'x', payload: { result: long } } as never).length).toBe(160);
  });
  it('agent 只在 payload.agent 为字符串时返回', () => {
    expect(eventAgent({ type: 'x', payload: { agent: 'specialists/io' } } as never)).toBe('specialists/io');
    expect(eventAgent({ type: 'x', payload: { agent: 1 } } as never)).toBe('');
  });
});

// 运行详情页签扩展（LoopForge run detail 产物/工作区对位）：五页签入口存在。
describe('RunDetailDrawer 页签', () => {
  it('主区提供 概览/节点/轨迹/产物/工作区 五页签', async () => {
    vi.mocked(getSession).mockResolvedValue({
      session: {
        session_id: 's1', case_id: 'c1', status: 'succeeded', title: '五页签', host: 'h1',
        entry: 'chain', prompt_tokens: 0, completion_tokens: 0, llm_calls: 0, cost_usd: 0,
      },
      steps: [],
    } as never);
    vi.mocked(listEventsBefore).mockResolvedValue([] as never);
    render(
      <AntApp>
        <RunDetailDrawer open run={{ session_id: 's1' }} onClose={() => {}} />
      </AntApp>,
    );
    expect(await screen.findByText('五页签')).toBeTruthy();
    expect(screen.getByText('概览')).toBeTruthy();
    expect(screen.getByText('轨迹')).toBeTruthy();
    expect(screen.getByText('产物')).toBeTruthy();
    expect(screen.getByText('工作区')).toBeTruthy();
  });
});
