// 需求页（M2c）单测：看板计数渲染/列表徽标映射/交付按钮显隐/加载更多。
// API 全 mock（不真打后端）；渲染断言走 DOM 文本（与既有页面测试同口径）。
// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../api/requirements', () => ({
  listRequirements: vi.fn(),
  getRequirementBoard: vi.fn(),
  getRequirement: vi.fn(),
  deliverRequirement: vi.fn(),
  linkRequirement: vi.fn(),
  unlinkRequirement: vi.fn(),
  deleteRequirement: vi.fn(),
  createRequirement: vi.fn(),
}));

import { listRequirements, getRequirementBoard, createRequirement } from '../../api/requirements';
import { RequirementsView } from './RequirementsView';

const mockList = vi.mocked(listRequirements);
const mockBoard = vi.mocked(getRequirementBoard);
const mockCreate = vi.mocked(createRequirement);

const row = (over: Partial<Record<string, unknown>> = {}) => ({
  title: '磁盘告警复盘',
  status: 'in_progress',
  priority: 'high',
  delivery_state: '',
  source_type: 'webhook',
  requirement_id: 7,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  session_ids: [],
  ...over,
});

afterEach(() => cleanup());

beforeEach(() => {
  vi.clearAllMocks();
  mockBoard.mockResolvedValue({ counts: { open: 3, in_progress: 2, done: 1 }, run_states: {} });
  mockList.mockResolvedValue({ items: [row(), row({ requirement_id: 8, title: '已闭环需求', status: 'done', delivery_state: 'delivered', run_state: 'running' })], next_cursor: '' });
});

const renderPage = () =>
  render(
    <AntApp>
      <RequirementsView />
    </AntApp>,
  );

describe('RequirementsView（M2c）', () => {
  it('看板计数条渲染（board counts 单源）', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText(/待处理 3/)).toBeTruthy());
    expect(screen.getByText(/处理中 2/)).toBeTruthy();
    expect(screen.getByText(/已闭环 1/)).toBeTruthy();
  });

  it('列表徽标映射：状态/优先级/运行态/来源', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('磁盘告警复盘')).toBeTruthy());
    expect(screen.getAllByText('处理中').length).toBeGreaterThan(0);
    expect(screen.getAllByText('高').length).toBeGreaterThan(0);
    expect(screen.getAllByText('事件源').length).toBeGreaterThan(0);
    expect(screen.getByText('运行中')).toBeTruthy(); // 第二行 run_state 徽标（后端派生零聚合）
  });

  it('交付按钮显隐：done 行不显示交付、非终态行显示', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('磁盘告警复盘')).toBeTruthy());
    // 两行：in_progress 行有「交付」按钮（role=button），done 行没有——
    // 按 role 精确断言（纯文本「交付」还命中列头与「已交付」Tag，不可计数）
    const deliverButtons = screen.getAllByRole('button', { name: '交付' });
    expect(deliverButtons.length).toBe(1);
  });
});

describe('RequirementsView 看板视图（M2c-②）', () => {
  it('切换看板：五列渲染且卡来自 status 过滤请求', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('磁盘告警复盘')).toBeTruthy());
    // 切到看板
    fireEvent.click(screen.getByText('看板'));
    await waitFor(() => expect(screen.getByLabelText('需求看板')).toBeTruthy());
    // 五列存在
    expect(document.querySelectorAll('.kanban-col').length).toBe(5);
    // listRequirements 被按 status 过滤调用（open/in_progress/done/cancelled/failed 各一次）
    const statusCalls = mockList.mock.calls.filter((c) => c[0] && (c[0] as { status?: string }).status);
    expect(statusCalls.length).toBeGreaterThanOrEqual(5);
  });
});

describe('RequirementsView 新建需求（M2c 走查修复）', () => {
  it('新建按钮开弹窗，提交调 create 端点并刷新', async () => {
    mockCreate.mockResolvedValue({ requirement: row({ requirement_id: 9, title: '新需求' }) } as never);
    renderPage();
    await waitFor(() => expect(screen.getByText('新建需求')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '新建需求' }));
    await waitFor(() => expect(screen.getByLabelText('标题')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '磁盘告警复盘' } });
    const ok = await screen.findByRole('button', { name: /创.?建/ });
    fireEvent.click(ok);
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    expect(mockCreate.mock.calls[0][0]).toMatchObject({ title: '磁盘告警复盘', priority: 'medium' });
  });
});
