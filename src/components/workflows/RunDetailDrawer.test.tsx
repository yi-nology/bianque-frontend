// 运行详情抽屉（frontend #6）：chain_node 事件 → 节点表；终态可重跑。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../api/sessions', () => ({
  getSession: vi.fn(),
  listEventsBefore: vi.fn(),
  rerunSessionNode: vi.fn(),
}));

import { getSession, listEventsBefore, rerunSessionNode } from '../../api/sessions';
import { RunDetailDrawer, eventAgent, eventPreview } from './RunDetailDrawer';

const ev = (id: number, payload: Record<string, unknown>) => ({
  id,
  type: 'chain_node',
  level: 'info',
  session_id: 's1',
  payload,
  occurred_at: '2026-12-05T01:00:00Z',
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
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
