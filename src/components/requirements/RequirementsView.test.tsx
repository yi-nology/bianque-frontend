// 需求页（M2c）单测：看板计数渲染/列表徽标映射/交付按钮显隐/加载更多。
// API 全 mock（不真打后端）；渲染断言走 DOM 文本（与既有页面测试同口径）。
// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, within } from '@testing-library/react';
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
  updateRequirement: vi.fn(),
  dispatchRequirement: vi.fn(),
}));

// 工作流模板目录（M4 模板市场）：平台/团队/包链三态；停用项不进候选。
vi.mock('../../api/chains', () => ({
  listChains: vi.fn(async () => ({
    chains: [
      { id: 'c1', slug: 'workflow/custom/disk', name: '磁盘排障链', description: '', spec_yaml: '', enabled: true, node_count: 3, created_by: 'alice', created_at: '', updated_at: '', team_id: '' },
      { id: 'c2', slug: 'workflow/team/ops', name: '团队巡检链', description: '', spec_yaml: '', enabled: true, node_count: 2, created_by: 'bob', created_at: '', updated_at: '', team_id: 'ops' },
      { id: 'c3', slug: 'workflow/custom/off', name: '停用链', description: '', spec_yaml: '', enabled: false, node_count: 1, created_by: 'alice', created_at: '', updated_at: '', team_id: '' },
    ],
  })),
}));

// 多会话只读投影（M2b）：列表外关联会话走 getSession 补拉——只替换该端点，
// 其余会话 API 保留真实实现（store 的列表轮询等模块加载面不破）。
vi.mock('../../api/sessions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/sessions')>();
  return { ...actual, getSession: vi.fn() };
});

import { listRequirements, getRequirementBoard, getRequirement, createRequirement, updateRequirement, dispatchRequirement, deleteRequirement } from '../../api/requirements';
import { getSession } from '../../api/sessions';
import { useSessionStore } from '../../store/sessionStore';
import { useComposerDraftStore } from '../../store/composerDraftStore';
import { useAssetNav } from '../../store/assetNavStore';
import { RequirementsView } from './RequirementsView';

const mockList = vi.mocked(listRequirements);
const mockBoard = vi.mocked(getRequirementBoard);
const mockCreate = vi.mocked(createRequirement);
const mockGetReq = vi.mocked(getRequirement);
const mockUpdate = vi.mocked(updateRequirement);
const mockDispatch = vi.mocked(dispatchRequirement);
const mockDelete = vi.mocked(deleteRequirement);
const mockGetSession = vi.mocked(getSession);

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

// usePersistedState（视图模式落 localStorage）使组件状态跨用例残留——夹具级清场
//（jsdom localStorage 同文件共享；不清则前序用例切的看板污染后续用例的挂载形态）。
beforeEach(() => localStorage.clear());

beforeEach(() => {
  vi.clearAllMocks();
  useSessionStore.setState({ sessions: [] });
  window.location.hash = '';
  mockGetReq.mockResolvedValue(row() as never);
  mockUpdate.mockResolvedValue({ requirement: row() } as never);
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

  it('列表首载失败：ErrorState 可重试，成功后表格回位（M2d 三态）', async () => {
    mockList.mockRejectedValueOnce(new Error('网关 502'));
    renderPage();
    expect(await screen.findByText('需求列表加载失败')).toBeTruthy();
    expect(screen.getAllByText('网关 502').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }));
    await waitFor(() => expect(screen.queryByText('需求列表加载失败')).toBeNull());
    expect(await screen.findByText('磁盘告警复盘')).toBeTruthy();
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

  it('拖动卡片落列调 update 端点（合法迁移交后端判定）', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('磁盘告警复盘')).toBeTruthy());
    fireEvent.click(screen.getByText('看板'));
    await waitFor(() => expect(screen.getByLabelText('需求看板')).toBeTruthy());
    const card = document.querySelector('.kanban-col[data-status="open"] .kanban-card') as Element;
    fireEvent.dragStart(card);
    const target = document.querySelector('.kanban-col[data-status="cancelled"] .kanban-col-body') as Element;
    fireEvent.dragOver(target);
    fireEvent.drop(target);
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ requirement_id: 7, status: 'cancelled' }));
  });

  it('非法迁移：后端 409 文案 toast 透出（done 仅经交付）', async () => {
    mockUpdate.mockRejectedValue(new Error('状态迁移非法: in_progress -> done（done 仅经交付判定；cancelled 终态）'));
    renderPage();
    await waitFor(() => expect(screen.getByText('磁盘告警复盘')).toBeTruthy());
    fireEvent.click(screen.getByText('看板'));
    await waitFor(() => expect(screen.getByLabelText('需求看板')).toBeTruthy());
    const card = document.querySelector('.kanban-col[data-status="open"] .kanban-card') as Element;
    fireEvent.dragStart(card);
    const target = document.querySelector('.kanban-col[data-status="done"] .kanban-col-body') as Element;
    fireEvent.dragOver(target);
    fireEvent.drop(target);
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ requirement_id: 7, status: 'done' }));
    await waitFor(() => expect(screen.getAllByText(/状态迁移非法/).length).toBeGreaterThan(0));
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

  it('详情深链：挂载时 #/requirements/7 直开抽屉（刷新/分享恢复）', async () => {
    mockGetReq.mockResolvedValue(row({ requirement_id: 7 }) as never);
    window.location.hash = '#/requirements/7';
    renderPage();
    await waitFor(() => expect(screen.getByText('需求 #7')).toBeTruthy());
    expect(mockGetReq).toHaveBeenCalledWith(7);
  });

  it('AI 澄清入口：抽屉点击预填 composer 草稿（含需求上下文）并回欢迎台', async () => {
    mockGetReq.mockResolvedValue(row({ requirement_id: 7 }) as never);
    window.location.hash = '#/requirements/7';
    useComposerDraftStore.getState().consume();
    renderPage();
    await waitFor(() => expect(screen.getByText('AI 澄清')).toBeTruthy());
    fireEvent.click(screen.getByText('AI 澄清'));
    const draft = useComposerDraftStore.getState().draft;
    expect(draft).toContain('需求 #7');
    expect(draft).toContain('磁盘告警复盘');
    // openWelcome 回会话页空态（view=sessions）
    expect(useAssetNav.getState().view).toBe('sessions');
  });

  it('点标题打开详情写 hash；关闭抽屉回列表 hash', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('磁盘告警复盘')).toBeTruthy());
    fireEvent.click(screen.getByText('磁盘告警复盘'));
    expect(window.location.hash).toBe('#/requirements/7');
    await waitFor(() => expect(screen.getByText('需求 #7')).toBeTruthy());
    fireEvent.click(document.querySelector('.ant-drawer-close') as Element);
    await waitFor(() => expect(window.location.hash).toBe('#/requirements'));
  });

  it('详情关联会话：列表命中用摘要、列表外按 ID 补拉详情（多会话只读投影）', async () => {
    mockGetReq.mockResolvedValue(row({ requirement_id: 7, session_ids: ['sess-a', 'old-1'] }) as never);
    useSessionStore.setState({
      sessions: [
        {
          session_id: 'sess-a', case_id: 'c-a', status: 'running', title: '磁盘检查',
          prompt_tokens: 0, completion_tokens: 0, llm_calls: 0, cost_usd: 0, host: 'h1',
          updated_at: new Date().toISOString(), cluster: '', target_pending: false, expert_slug: 'kylin',
        },
      ],
    });
    mockGetSession.mockResolvedValue({
      session: { session_id: 'old-1', status: 'succeeded', title: '修复验证', case_id: 'c-b', host: 'h2' },
      steps: [],
    } as never);
    window.location.hash = '#/requirements/7';
    renderPage();
    await waitFor(() => expect(screen.getByText('需求 #7')).toBeTruthy());
    expect(await screen.findByText('磁盘检查')).toBeTruthy();
    expect(await screen.findByText('修复验证')).toBeTruthy();
    // 断言收敛在抽屉内：「运行中」在列表运行态徽标位也存在（同名不同源）
    const drawer = within(document.querySelector('.ant-drawer-body') as HTMLElement);
    expect(drawer.getByText('运行中')).toBeTruthy();
    expect(drawer.getByText('已完成')).toBeTruthy();
    expect(drawer.getByText('@kylin')).toBeTruthy();
    // 列表命中的会话不再打详情（列表单源）；列表外按 ID 补拉一次
    expect(mockGetSession).toHaveBeenCalledTimes(1);
    expect(mockGetSession).toHaveBeenCalledWith('old-1');
  });
});


describe('RequirementsView 模板绑定与派发（M4 模板市场）', () => {
  it('详情显示绑定模板名；点「派发工作流」按绑定模板提交 dispatch', async () => {
    mockGetReq.mockResolvedValue(row({ requirement_id: 7, chain_slug: 'workflow/custom/disk' }) as never);
    mockDispatch.mockResolvedValue({
      session_id: 'sess-new',
      chain_slug: 'workflow/custom/disk',
      requirement: row({ requirement_id: 7, chain_slug: 'workflow/custom/disk', session_ids: ['sess-new'] }),
    } as never);
    window.location.hash = '#/requirements/7';
    renderPage();
    await waitFor(() => expect(screen.getByText('需求 #7')).toBeTruthy());
    // 模板 tag 用名称（不是裸 slug）
    expect(screen.getByText('模板 磁盘排障链')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '派发工作流' }));
    await waitFor(() => expect(screen.getByText('派发工作流 · 需求 #7')).toBeTruthy());
    fireEvent.click(await screen.findByRole('button', { name: /确认派发/ }));
    await waitFor(() => expect(mockDispatch).toHaveBeenCalledTimes(1));
    expect(mockDispatch.mock.calls[0][0]).toBe(7);
    expect(mockDispatch.mock.calls[0][1]).toMatchObject({ chain_slug: 'workflow/custom/disk', input: '磁盘告警复盘' });
  });
});

describe('RequirementsView 搜索/批量操作（0.8.0）', () => {
  it('搜索框防抖后带 q 重启首屏查询（服务端标题模糊）', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('磁盘告警复盘')).toBeTruthy());
    fireEvent.change(screen.getByPlaceholderText('搜索标题'), { target: { value: 'disk' } });
    await waitFor(
      () => expect(mockList.mock.calls.some((c) => (c[0] as { q?: string } | undefined)?.q === 'disk')).toBe(true),
      { timeout: 2000 },
    );
    const call = mockList.mock.calls.find((c) => (c[0] as { q?: string } | undefined)?.q === 'disk');
    expect(call?.[0]).toMatchObject({ limit: 50, q: 'disk' });
  });

  it('多选行后批量删除逐条 force 删除', async () => {
    mockDelete.mockResolvedValue({} as never);
    renderPage();
    await waitFor(() => expect(screen.getByText('磁盘告警复盘')).toBeTruthy());
    const box = document.querySelector('.ant-table-tbody tr.ant-table-row .ant-checkbox-input') as HTMLElement;
    fireEvent.click(box); // 第一行勾选（跳过 measure-row 里的全选框）
    expect(await screen.findByText(/已选 1 项/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '批量删除' }));
    const pop = document.querySelector('.ant-popover') as HTMLElement;
    fireEvent.click(within(pop).getByRole('button', { name: /^删\s*除$/ }));
    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith(7, true));
  });

  it('关联会话列：列表行 session_ids 批量回填（行内直达入口）', async () => {
    mockList.mockResolvedValue({
      items: [row({ requirement_id: 7, session_ids: ['sess-x', 'sess-y'] })],
      next_cursor: '',
    });
    renderPage();
    await waitFor(() => expect(screen.getByText('2 个')).toBeTruthy());
  });

  it('筛选变化清空多选（隐藏行不被批量删）', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('磁盘告警复盘')).toBeTruthy());
    fireEvent.click(document.querySelector('.ant-table-tbody tr.ant-table-row .ant-checkbox-input') as HTMLElement);
    expect(await screen.findByText(/已选 1 项/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('搜索标题'), { target: { value: '不存在xyz' } });
    await waitFor(() => expect(screen.queryByText(/已选 1 项/)).toBeNull(), { timeout: 2000 });
  });
});

describe('RequirementsView 编辑台账（frontend #7）', () => {
  it('详情编辑标题/优先级/负责人并调 update 端点', async () => {
    mockGetReq.mockResolvedValue(row({ requirement_id: 7, owner: '' }) as never);
    window.location.hash = '#/requirements/7';
    renderPage();
    await waitFor(() => expect(screen.getByText('需求 #7')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /^编\s*辑$/ }));
    await waitFor(() => expect(screen.getByLabelText('负责人')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '磁盘告警复盘（改派）' } });
    fireEvent.change(screen.getByLabelText('负责人'), { target: { value: 'alice' } });
    fireEvent.click(await screen.findByRole('button', { name: /^保\s*存$/ }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate.mock.calls[0][0]).toMatchObject({
      requirement_id: 7, title: '磁盘告警复盘（改派）', owner: 'alice',
    });
  });
});
