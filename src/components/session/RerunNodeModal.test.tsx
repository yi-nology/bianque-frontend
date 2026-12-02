// RerunNodeModal 单测（M3-C3）：节点投影（node_id 优先/旧 path 回退/最近状态覆盖/非链事件忽略）
// + 默认节点提交 reopen + force 模式透传 + 非链会话空态。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../api/sessions', () => ({ rerunSessionNode: vi.fn(async () => ({ session_id: 'sess-1', chain_slug: 'ops', node_id: 'a', mode: 'reopen', run: ['a', 'b'], skip: [], reopened: ['a'], anomalies: [] })) }));
vi.mock('../../store/sessionStore', () => ({ useSessionStore: (sel: (s: { events: unknown[] }) => unknown) => sel({ events: mockEvents }) }));

import { rerunSessionNode } from '../../api/sessions';
import { RerunNodeModal, chainNodesOf } from './RerunNodeModal';
import type { WireEvent } from '../../types/domain';

const ev = (id: number, type: string, payload: Record<string, unknown>): WireEvent => ({ id, type: type as WireEvent['type'], level: 'info', session_id: 'sess-1', payload, occurred_at: '' });

let mockEvents: WireEvent[] = [];
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mockEvents = [];
});

const session = { session_id: 'sess-1', status: 'failed', title: 't' } as never;
const renderModal = () => render(<AntApp><RerunNodeModal session={session} open onClose={() => {}} /></AntApp>);

describe('chainNodesOf（M3-C3 投影）', () => {
  it('node_id 优先/path 回退/同节点最近状态覆盖/非链事件忽略', () => {
    const nodes = chainNodesOf([
      ev(1, 'chain_node', { node_id: 'a', node_type: 'agent', status: 'running' }),
      ev(2, 'chain_node', { node_id: 'a', node_type: 'agent', status: 'succeeded' }),
      ev(3, 'chain_node', { path: '2/then/0', node_type: 'tool', status: 'failed' }), // 旧 v2 树模型
      ev(4, 'tool_call', { tool: 'x' }),
    ]);
    expect(nodes.map((n) => `${n.id}:${n.status}`)).toEqual(['a:succeeded', '2/then/0:failed']);
  });
});

describe('RerunNodeModal', () => {
  it('默认选首节点按 reopen 提交（api 收到 session/node/mode）', async () => {
    mockEvents = [ev(1, 'chain_node', { node_id: 'a', node_type: 'agent', status: 'failed' }), ev(2, 'chain_node', { node_id: 'b', node_type: 'agent', status: 'succeeded' })];
    renderModal();
    expect(screen.getByText('a · agent')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /开始重跑/ }));
    await waitFor(() => expect(rerunSessionNode).toHaveBeenCalledWith('sess-1', 'a', 'reopen'));
    expect(await screen.findByText(/已重开会话/)).toBeTruthy();
  });

  it('force 模式透传', async () => {
    mockEvents = [ev(1, 'chain_node', { node_id: 'a', node_type: 'agent', status: 'failed' })];
    renderModal();
    fireEvent.click(screen.getByText('强制重跑（仅此节点）'));
    fireEvent.click(screen.getByRole('button', { name: /开始重跑/ }));
    await waitFor(() => expect(rerunSessionNode).toHaveBeenCalledWith('sess-1', 'a', 'force'));
  });

  it('无链节点给空态（不是可提交的空选择）', () => {
    renderModal();
    expect(screen.getByText('本会话没有可重跑的链节点')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /开始重跑/ })).toBeTruthy(); // 确认钮仍在但提交会被 warning 拦（无节点）
  });
});