// SessionHistory 组件测试（jsdom）：项目手风琴分组（0.23：置顶/待审批/项目组/未归属）、
// 折叠持久化、过滤强制展开、组内「显示更多」、组头操作（+ 新建会话归属/编辑项目）、
// 选中跟随滚动/折叠组选中提示点/键盘选中/深链数据后到补滚。
// store 用真实 zustand（setState 注入夹具），api 层 mock（键盘选中会触发详情拉取；
// 项目清单走 projectStore 夹具种子，组件挂载即拉项目清单）。
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App as AntApp } from 'antd';
import { cleanup, fireEvent, render, screen, act } from '@testing-library/react';
import { SessionHistory } from './SessionList';
import { useSessionStore } from '../../store/sessionStore';
import { useAuthStore } from '../../store/authStore';
import { useProjectStore } from '../../store/projectStore';
import { useAssetNav } from '../../store/assetNavStore';
import type { ProjectView, SessionSummaryView } from '../../types/api';

vi.mock('../../api/sessions', () => ({
  deleteSession: vi.fn(async () => ({})),
  renameSession: vi.fn(async () => ({})),
  // 详情拉取永不落定：键盘选中用例只关心 selectedId 落store，不关心后续链路
  getSession: vi.fn(() => new Promise(() => {})),
  listSessions: vi.fn(async () => ({ items: [], next_cursor: '' })),
}));

// 项目清单/团队接口 mock：SessionList 挂载即拉项目（store 内部去重）；编辑弹窗建表单拉团队
vi.mock('../../api/projects', () => ({
  listProjects: vi.fn(async () => ({ items: [] })),
  createProject: vi.fn(async () => ({ id: 'proj-new', name: 'x', description: '', color: '', team_id: '', creator: '', created_at: '', updated_at: '' })),
  updateProject: vi.fn(async () => ({ id: 'proj-a', name: 'x', description: '', color: '', team_id: '', creator: '', created_at: '', updated_at: '' })),
  deleteProject: vi.fn(async () => ({ id: 'proj-a', unassigned_sessions: 0 })),
}));

vi.mock('../../api/teams', () => ({
  myTeams: vi.fn(async () => ({ slugs: [] })),
}));

const COLLAPSED_KEY = 'bq.console.historyGroupsCollapsed';

function fixture(over: Partial<SessionSummaryView>): SessionSummaryView {
  return {
    session_id: 's-x',
    case_id: 'case-x',
    status: 'succeeded',
    title: '会话',
    host: 'host-1',
    prompt_tokens: 0,
    completion_tokens: 0,
    llm_calls: 0,
    cost_usd: 0,
    updated_at: '',
    cluster: '',
    target_pending: false,
    ...over,
  };
}

const todayRow = fixture({ session_id: 's-today', case_id: 'c-today', title: '今晚会话', updated_at: new Date().toISOString() });
const yesterdayRow = fixture({
  session_id: 's-yesterday',
  case_id: 'c-yesterday',
  title: '昨天会话',
  updated_at: new Date(Date.now() - 24 * 3600_000).toISOString(),
});
const oldRow = fixture({ session_id: 's-old', case_id: 'c-old', title: '陈年会话', updated_at: new Date(Date.now() - 30 * 24 * 3600_000).toISOString() });
const waitingRow = fixture({ session_id: 's-wait', case_id: 'c-wait', title: '待审批会话', status: 'waiting_approval', updated_at: new Date().toISOString() });

// 项目夹具（0.23 项目手风琴）：projA 更新时间较新（清单序在前）；projB 空项目组用
const projA: ProjectView = { id: 'proj-a', name: '支付网关', description: '', color: '#e85d75', team_id: '', creator: '', created_at: '', updated_at: '' };
const projB: ProjectView = { id: 'proj-b', name: '618 保障', description: '', color: '', team_id: '', creator: '', created_at: '', updated_at: '' };

// projA 内的会话夹具：i 越大 updated_at 越新（组内排序新→旧 = 序号倒序展示）
function projSession(i: number): SessionSummaryView {
  return fixture({
    session_id: `s-p${i}`,
    case_id: `c-p${i}`,
    title: `项目会话${i}`,
    project_id: 'proj-a',
    updated_at: new Date(Date.now() - (7 - i) * 60_000).toISOString(),
  });
}

function seedProjects(items: ProjectView[]) {
  useProjectStore.setState({ items, activeId: 'none', loaded: true });
}

// 项目清单种子复位（文件级：每个用例前清项目清单，describe 级 beforeEach 再叠会话夹具）
beforeEach(() => {
  useProjectStore.setState({ items: [], activeId: 'none', loaded: true });
});

function seedStore(sessions: SessionSummaryView[], selectedId: string | null = null) {
  // 批B3：分页切片一并复位（游标缺省空=已尽 → 既有用例不见「加载更多」按钮）
  useSessionStore.setState({ sessions, selectedId, listFailCount: 0, sessionsNextCursor: '', sessionsLoadingMore: false });
}

describe('SessionHistory 侧栏会话历史', () => {
  beforeAll(() => {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
      dispatchEvent() { return false; },
    })) as unknown as typeof window.matchMedia;
    Element.prototype.scrollIntoView = vi.fn();
  });

  beforeEach(() => {
    localStorage.clear();
    seedStore([]);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('项目分组渲染：置顶/待审批先于项目组，未归属殿后；组头计数+选中标记', () => {
    seedProjects([projA, projB]);
    // projB 有会话（避免空组占位干扰计数断言）；oldRow/todayRow 无 project_id → 未归属
    const pbRow = fixture({ session_id: 's-pb', case_id: 'c-pb', title: '保障会话', project_id: 'proj-b', updated_at: new Date().toISOString() });
    const paYesterday = fixture({ session_id: 's-pa-y', case_id: 'c-pa-y', title: '网关会话', project_id: 'proj-a', updated_at: new Date(Date.now() - 24 * 3600_000).toISOString() });
    seedStore([oldRow, todayRow, waitingRow, pbRow, paYesterday], 's-today');
    const { container } = render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    // 组序（aria-label 锚定）：待审批 < 支付网关 < 618 保障 < 未归属
    const html = container.innerHTML;
    const idx = (t: string) => html.indexOf(t);
    expect(idx('待审批分组')).toBeGreaterThan(-1);
    expect(idx('待审批分组')).toBeLessThan(idx('支付网关分组'));
    expect(idx('支付网关分组')).toBeLessThan(idx('618 保障分组'));
    expect(idx('618 保障分组')).toBeLessThan(idx('未归属分组'));
    // 组头计数
    expect(screen.getByRole('button', { name: '折叠支付网关分组（1 个会话）' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '折叠未归属分组（2 个会话）' })).toBeTruthy();
    // 选中行 data-selected 落标（scrollIntoView 跟随的查询锚点）
    expect(document.querySelector('[data-selected="true"]')?.textContent).toContain('今晚会话');
  });

  it('project_id 失联项目（已删/不可见）回落未归属：会话不消失', () => {
    seedProjects([projA]);
    const gone = fixture({ session_id: 's-gone', case_id: 'c-gone', title: '孤儿会话', project_id: 'proj-gone', updated_at: new Date().toISOString() });
    seedStore([todayRow, gone]);
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    // proj-gone 不在清单 ⇒ 孤儿会话与 todayRow 一同落未归属组
    expect(screen.getByRole('button', { name: '折叠未归属分组（2 个会话）' })).toBeTruthy();
    expect(screen.getByText('孤儿会话')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /proj-gone/ })).toBeNull();
  });

  it('行前置状态槽：running 行挂脉冲点，终态行不挂', () => {
    const runningRow = fixture({ session_id: 's-run', case_id: 'c-run', title: '运行会话', status: 'running', updated_at: new Date().toISOString() });
    seedStore([runningRow, todayRow]);
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    expect(document.querySelector('.history-run-dot')).not.toBeNull();
    expect(screen.getByText('运行会话')).toBeTruthy();
    // 终态行无脉冲点（整表仅 running 行一颗）
    expect(document.querySelectorAll('.history-run-dot').length).toBe(1);
  });

  it('失败/超时行挂叹号；手动取消不挂（LoopForge 会话行回复状态）', () => {
    const failedRow = fixture({ session_id: 's-fail', case_id: 'c-fail', title: '失败会话', status: 'failed', updated_at: new Date().toISOString() });
    const timeoutRow = fixture({ session_id: 's-to', case_id: 'c-to', title: '超时会话', status: 'timed_out', updated_at: new Date().toISOString() });
    const cancelledRow = fixture({ session_id: 's-cancel', case_id: 'c-cancel', title: '取消会话', status: 'cancelled', updated_at: new Date().toISOString() });
    seedStore([failedRow, timeoutRow, cancelledRow]);
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    expect(document.querySelectorAll('.history-fail-dot').length).toBe(2);
    expect(screen.getAllByLabelText('失败').length).toBe(2);
    // 手动取消是用户动作，不加异常标记
    expect(screen.queryByText('取消会话')?.closest('.history-item')?.querySelector('.history-fail-dot')).toBeNull();
  });

  it('分组可折叠：点组头收起本组行，计数保留在 aria 标签', () => {
    seedProjects([projA]);
    const paRow = fixture({ session_id: 's-pa', case_id: 'c-pa', title: '网关会话', project_id: 'proj-a', updated_at: new Date(Date.now() - 24 * 3600_000).toISOString() });
    seedStore([todayRow, paRow]);
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    fireEvent.click(screen.getByRole('button', { name: /折叠未归属分组/ }));
    expect(screen.queryByText('今晚会话')).toBeNull();
    // 项目组不受影响
    expect(screen.getByText('网关会话')).toBeTruthy();
    // 展开态 aria 翻转
    expect(screen.getByRole('button', { name: /展开未归属分组/ })).toBeTruthy();
  });

  it('折叠持久化：写入 localStorage（项目键名），重挂载保持折叠', () => {
    seedStore([todayRow, yesterdayRow]);
    const { unmount } = render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    fireEvent.click(screen.getByRole('button', { name: /折叠未归属分组/ }));
    expect(JSON.parse(localStorage.getItem(COLLAPSED_KEY)!)).toContain('unassigned');
    unmount();

    // 重挂载后未归属组（含新会话）仍折叠
    const newToday = fixture({ session_id: 's-t2', case_id: 'c-t2', title: '新会话', updated_at: new Date().toISOString() });
    seedStore([todayRow, newToday, yesterdayRow]);
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    expect(screen.queryByText('今晚会话')).toBeNull();
    expect(screen.queryByText('新会话')).toBeNull();
    expect(screen.getByRole('button', { name: /展开未归属分组（3 个会话）/ })).toBeTruthy();
  });

  it('过滤中强制展开：折叠组里的匹配项不被折叠吞掉', () => {
    seedStore([todayRow, yesterdayRow]);
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    fireEvent.click(screen.getByRole('button', { name: /折叠未归属分组/ }));
    expect(screen.queryByText('今晚会话')).toBeNull();

    fireEvent.change(screen.getByPlaceholderText(/过滤当前列表/), { target: { value: '今晚' } });
    expect(screen.getByText('今晚会话')).toBeTruthy();
    // 不匹配的行仍被过滤掉
    expect(screen.queryByText('昨天会话')).toBeNull();
  });

  it('选中会话变化时 scrollIntoView 跟随（⌘K/深链打开场景）', () => {
    seedStore([todayRow, oldRow]);
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    const calls = (Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>).mock.calls.length;
    act(() => {
      seedStore([todayRow, oldRow], 's-old');
    });
    expect((Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(calls);
  });

  it('空态与无匹配空态', () => {
    seedStore([]);
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    expect(screen.getByText(/暂无会话/)).toBeTruthy();
  });

  // 批次三百二十六：空态不得掩盖加载失败（生产 swap 颠簸实弹——轮询超时被静默吞，
  // 用户只见「暂无会话」误判平台无数据）。连续失败>0 时出降级警示+立即重试。
  it('加载失败降级态：警示+重试钮，且不显「暂无会话」', () => {
    seedStore([]);
    useAuthStore.setState({ role: 'user' }); // 批673：警示面只属登录态——匿名走登录引导分支
    useSessionStore.setState({ listFailCount: 3 });
    const refresh = vi.fn();
    render(<AntApp><SessionHistory refresh={refresh} /></AntApp>);
    expect(screen.getByText(/会话列表加载失败（连续 3 次）/)).toBeTruthy();
    expect(screen.queryByText(/暂无会话/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /立即重试/ }));
    expect(refresh).toHaveBeenCalledTimes(1);
    useAuthStore.setState({ role: 'anonymous' });
  });

  // 批673：匿名加载失败是钳制语义（列表按 creator 过滤，匿名无可看点）——登录引导
  // 替代「服务可能高载」误导重试。
  it('匿名加载失败：登录引导而非高载警示', () => {
    seedStore([]);
    useAuthStore.setState({ role: 'anonymous' });
    useSessionStore.setState({ listFailCount: 3 });
    const setLoginOpen = vi.fn();
    useAuthStore.setState({ setLoginOpen });
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    expect(screen.getByText(/提问与管理功能需登录后使用/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /点此登录/ }));
    expect(setLoginOpen).toHaveBeenCalledWith(true);
    expect(screen.queryByText(/会话列表加载失败/)).toBeNull();
  });

  // 失败计数契约：轮询失败累加、成功清零——降级态的判据单源在 store。
  it('refreshSessions 失败计数：失败累加/成功清零', async () => {
    const { listSessions } = await import('../../api/sessions');
    (listSessions as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new Error('host thrash'))
      .mockRejectedValueOnce(new Error('host thrash'));
    useSessionStore.setState({ listFailCount: 0 });
    useSessionStore.getState().refreshSessions();
    await vi.waitFor(() => expect(useSessionStore.getState().listFailCount).toBe(1));
    useSessionStore.getState().refreshSessions();
    await vi.waitFor(() => expect(useSessionStore.getState().listFailCount).toBe(2));
    (listSessions as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ items: [todayRow], next_cursor: '' });
    useSessionStore.getState().refreshSessions();
    await vi.waitFor(() => expect(useSessionStore.getState().listFailCount).toBe(0));
  });

  it('折叠组含选中会话：组头亮提示点 + aria 提示，展开后消失', () => {
    seedProjects([projA]);
    const paRow = fixture({ session_id: 's-pa2', case_id: 'c-pa2', title: '网关会话二', project_id: 'proj-a', updated_at: new Date().toISOString() });
    seedStore([todayRow, oldRow, paRow], 's-today');
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    fireEvent.click(screen.getByRole('button', { name: /折叠未归属分组/ }));
    const head = screen.getByRole('button', { name: /展开未归属分组（2 个会话，含选中会话）/ });
    expect(head.querySelector('.history-group-dot')).toBeTruthy();
    // 非选中所在组（项目组，保持展开态）不亮点
    expect(screen.getByRole('button', { name: /折叠支付网关分组/ }).querySelector('.history-group-dot')).toBeNull();
    // 展开后行可见，提示点消失
    fireEvent.click(screen.getByRole('button', { name: /展开未归属分组/ }));
    expect(screen.getByText('今晚会话')).toBeTruthy();
    expect(document.querySelector('.history-group-dot')).toBeNull();
  });

  it('键盘可达：行聚焦后 Enter 选中（store selectedId 落账）', () => {
    seedStore([todayRow, oldRow]);
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    const row = screen.getByText('陈年会话').closest('.history-item')!;
    expect(row.getAttribute('tabindex')).toBe('0');
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(useSessionStore.getState().selectedId).toBe('s-old');
    expect(row.className).toContain('active');
  });

  it('深链数据后到：sessions 到货补滚一次，轮询刷新不重滚', () => {
    seedStore([], 's-old');
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    const spy = Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>;
    const before = spy.mock.calls.length;
    // 10s 轮询把列表送来 → 补滚
    act(() => {
      seedStore([todayRow, oldRow], 's-old');
    });
    expect(spy.mock.calls.length).toBe(before + 1);
    // 后续轮询刷新（新数组同选中）→ 不再拽回
    act(() => {
      seedStore([todayRow, oldRow], 's-old');
    });
    expect(spy.mock.calls.length).toBe(before + 1);
  });

  it('`/` 全局聚焦过滤框；Esc 有值清空、无值交焦', () => {
    seedStore([todayRow, oldRow]);
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    const input = screen.getByPlaceholderText(/过滤当前列表/) as HTMLInputElement;
    // `/` 在 body 上按下 → 聚焦过滤框
    fireEvent.keyDown(window, { key: '/' });
    expect(document.activeElement).toBe(input);
    // 输入框内按 `/` 不被劫持（不触发清空/焦点迁移逻辑）
    fireEvent.change(input, { target: { value: '陈年' } });
    fireEvent.keyDown(input, { key: '/' });
    expect(input.value).toBe('陈年');
    // Esc 有值 → 清空回全列表；无值 → blur
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.value).toBe('');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(document.activeElement).not.toBe(input);
  });

  it('过滤匹配扩展 cluster 字段', () => {
    const k8sRow = fixture({ session_id: 's-k8s', case_id: 'c-k8s', title: '集群诊断', cluster: 'prod-cluster' });
    seedStore([todayRow, k8sRow]);
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    fireEvent.change(screen.getByPlaceholderText(/过滤当前列表/), { target: { value: 'prod-cluster' } });
    expect(screen.getByText('集群诊断')).toBeTruthy();
    expect(screen.queryByText('今晚会话')).toBeNull();
  });

  it('滚动位置保持：切页（卸载）返回（重挂载）恢复上次位置', () => {
    // 先归零模块级残留（scroll 事件不触发则不写入）
    const first = render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    act(() => {
      seedStore([todayRow, oldRow]);
    });
    const firstEl = first.container.querySelector('.side-history-list') as HTMLElement;
    firstEl.scrollTop = 0;
    firstEl.dispatchEvent(new Event('scroll'));
    first.unmount();
    // 第二次挂载：滚到 123（jsdom 赋值不派发 scroll 事件，手动触发模拟真实滚动）
    const second = render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    act(() => {
      seedStore([todayRow, oldRow]);
    });
    const el = second.container.querySelector('.side-history-list') as HTMLElement;
    el.scrollTop = 123;
    el.dispatchEvent(new Event('scroll'));
    second.unmount();
    // 重挂载：数据到货后恢复 123
    const third = render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    act(() => {
      seedStore([todayRow, oldRow]);
    });
    expect((third.container.querySelector('.side-history-list') as HTMLElement).scrollTop).toBe(123);
  });
});

describe('SessionHistory 目标待确认徽标显示契约（批次二百六十一）', () => {
  beforeAll(() => {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, dispatchEvent() { return false; },
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    cleanup();
    useSessionStore.setState({ sessions: [], selectedId: null });
  });

  it('身份槽专家名优先（批六四四）：expert_slug 显示专家名，localhost 不再出现', () => {
    const expRow = fixture({ session_id: 's-expx', title: '巡检会话', host: 'localhost', expert_slug: 'workflow/system-patrol', updated_at: new Date().toISOString() });
    seedStore([expRow]);
    const r = render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    // 名册未加载 → 回落尾段 system-patrol（渐进增强语义）；localhost 不出现
    expect(r.container.textContent).toContain('system-patrol');
    expect(r.container.textContent).not.toContain('localhost');
    // tooltip（处理专家 · 目标主机）在 antd 是 hover 懒挂载，jsdom 无 hover 不进 DOM——
    // 内容面靠代码评审与真浏览器走查兜，不在 jsdom 断言。
  });

  it('无专家 + 非本机 host 照旧显示主机名（远程场景连接目标是关键事实）', () => {
    const remote = fixture({ session_id: 's-remote', title: '远程会话', host: 'web-01', updated_at: new Date().toISOString() });
    seedStore([remote]);
    const r = render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    expect(r.container.textContent).toContain('web-01');
  });

  it('终端态待确认位不挂徽标（实弹 sess-1010-akyekwwv：问候会话 succeeded 仍索主机）', () => {
    seedStore([fixture({ session_id: 's-term', title: '你好', status: 'succeeded', target_pending: true, host: '', updated_at: new Date().toISOString() })]);
    const r = render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    expect(r.container.textContent).not.toContain('目标待确认');
  });

  it('非终端态待确认位照旧挂徽标（反问轮中如实显示）', () => {
    seedStore([fixture({ session_id: 's-live', title: '诊断中', status: 'running', target_pending: true, host: '', updated_at: new Date().toISOString() })]);
    const r = render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    expect(r.container.textContent).toContain('目标待确认');
  });
});

describe('SessionHistory 置顶分组（批次六百三十九，ZCode TaskList pinnedTasks 对标）', () => {
  beforeAll(() => {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
      dispatchEvent() { return false; },
    })) as unknown as typeof window.matchMedia;
    Element.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    localStorage.clear();
    seedStore([]);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('置顶组在最顶，先于待审批组（「我要盯的」优先于「平台要审的」）', () => {
    seedStore([todayRow, waitingRow]);
    const { container } = render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    // 置顶今天会话 → 进置顶组（每行都有同名置顶钮，须锚定到具体行）
    fireEvent.click(screen.getByText('今晚会话').closest('.history-item')!.querySelector('button[aria-label="置顶会话"]')!);
    const html = container.innerHTML;
    expect(html.indexOf('置顶分组')).toBeGreaterThan(-1);
    expect(html.indexOf('置顶分组')).toBeLessThan(html.indexOf('待审批分组'));
    // 置顶会话不再出现在未归属组（不双列）
    const todayGroupRows = container.innerHTML.slice(html.indexOf('未归属分组'));
    expect(todayGroupRows).not.toContain('今晚会话');
  });

  it('置顶持久化：写 localStorage，重挂载保持；取消置顶回归时间组', () => {
    seedStore([todayRow, yesterdayRow]);
    const { unmount } = render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    fireEvent.click(screen.getByText('今晚会话').closest('.history-item')!.querySelector('button[aria-label="置顶会话"]')!);
    expect(JSON.parse(localStorage.getItem('bq.console.pinnedSessions')!)).toEqual(['s-today']);
    unmount();
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    expect(screen.getByRole('button', { name: /置顶分组/ })).toBeTruthy();
    expect(screen.getByText('今晚会话')).toBeTruthy();
    // 取消置顶 → 回未归属组（todayRow 无 project_id）
    fireEvent.click(screen.getByRole('button', { name: '取消置顶' }));
    expect(screen.queryByRole('button', { name: /置顶分组/ })).toBeNull();
    expect(screen.getByRole('button', { name: /未归属分组/ })).toBeTruthy();
  });

  it('删除置顶会话同步清表（死引用不脏列表）', async () => {
    localStorage.setItem('bq.console.pinnedSessions', JSON.stringify(['s-old']));
    seedStore([oldRow]);
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    expect(screen.getByRole('button', { name: /置顶分组/ })).toBeTruthy();
    // 删除该会话（Popconfirm 确认）
    fireEvent.click(screen.getByRole('button', { name: '删除会话' }));
    fireEvent.click(await screen.findByText(/删\s*除/, { selector: 'button span' }));
    await vi.waitFor(() => {
      expect(JSON.parse(localStorage.getItem('bq.console.pinnedSessions') ?? '[]')).toEqual([]);
    });
    expect(screen.queryByRole('button', { name: /置顶分组/ })).toBeNull();
  });
});

describe('未读蓝点（批六四八）', () => {
  it('unread 会话行渲染蓝点；已读行不渲染', () => {
    act(() => {
      useSessionStore.setState({
        sessions: [
          fixture({ session_id: 's-u', case_id: 'c-u', title: '未读会话', status: 'succeeded', unread: true }),
          fixture({ session_id: 's-r', case_id: 'c-r', title: '已读会话', status: 'succeeded' }),
        ],
      });
    });
    const { container } = render(
      <AntApp>
        <SessionHistory refresh={() => {}} />
      </AntApp>,
    );
    expect(screen.getByText('未读会话')).toBeTruthy();
    // 蓝点=未读行内有 .ant-badge；已读行没有
    const unreadRow = screen.getByText('未读会话').closest('.history-item');
    expect(unreadRow?.querySelector('.ant-badge')).toBeTruthy();
    const readRow = screen.getByText('已读会话').closest('.history-item');
    expect(readRow?.querySelector('.ant-badge')).toBeFalsy();
    void container;
  });
});

// ── 加载更多（批B3 keyset 分页信封 {items, next_cursor}）──
// M-3 纪律：按钮显隐与续页判定唯一判据是 next_cursor===''（已尽），禁止以 items
// 长度判定——team/可见性过滤下「items:[] + 非空游标」是合法形态，此时按钮必须仍在。
describe('SessionHistory 加载更多（批B3 keyset 分页）', () => {
  beforeAll(() => {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
      dispatchEvent() { return false; },
    })) as unknown as typeof window.matchMedia;
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("游标已尽（next_cursor=''）不渲染「加载更多」按钮", () => {
    seedStore([todayRow]);
    useSessionStore.setState({ sessionsNextCursor: '' });
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    expect(screen.queryByRole('button', { name: /加载更多/ })).toBeNull();
  });

  it('非空游标渲染按钮；items:[] 也不缺席（M-3：判据是游标而非列表长度）', () => {
    seedStore([]);
    useSessionStore.setState({ sessionsNextCursor: 'cur-1' });
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    expect(screen.getByRole('button', { name: /加载更多/ })).toBeTruthy();
  });

  it('点击按钮经 store.loadMoreSessions 续拉（cursor 透传），游标收口后按钮消失', async () => {
    seedStore([todayRow]);
    useSessionStore.setState({ sessionsNextCursor: 'cur-1' });
    const { listSessions } = await import('../../api/sessions');
    (listSessions as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ items: [yesterdayRow], next_cursor: '' });
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    fireEvent.click(screen.getByRole('button', { name: /加载更多/ }));
    await vi.waitFor(() => {
      expect(listSessions).toHaveBeenCalledWith(expect.objectContaining({ cursor: 'cur-1' }));
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole('button', { name: /加载更多/ })).toBeNull(); // next_cursor='' → 收口
      expect(screen.getByText('昨天会话')).toBeTruthy(); // 续拉行入列
    });
  });

  it('续拉进行中按钮 loading 态（重复点击不发第二发）', async () => {
    seedStore([todayRow]);
    useSessionStore.setState({ sessionsNextCursor: 'cur-1' });
    const { listSessions } = await import('../../api/sessions');
    (listSessions as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise(() => {})); // 永不落定
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    fireEvent.click(screen.getByRole('button', { name: /加载更多/ }));
    await vi.waitFor(() => {
      const btn = screen.getByRole('button', { name: /加载更多/ }) as HTMLButtonElement;
      expect(btn.disabled).toBe(true); // antd loading ⇒ disabled
    });
    expect(useSessionStore.getState().sessionsLoadingMore).toBe(true);
  });
});

// ── 0.23 项目手风琴：组头操作/显示更多/编辑项目闭环 ──
describe('SessionHistory 项目手风琴（0.23）', () => {
  beforeAll(() => {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
      dispatchEvent() { return false; },
    })) as unknown as typeof window.matchMedia;
    Element.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    localStorage.clear();
    seedStore([]);
    useAuthStore.setState({ role: 'user' });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    useAuthStore.setState({ role: 'anonymous' });
  });

  it('空项目组渲染占位（项目常驻侧栏）', () => {
    seedProjects([projA, projB]);
    seedStore([todayRow]);
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    // projA/projB 均无会话 ⇒ 两个空组各出占位
    expect(screen.getAllByText('暂无会话 · 点组头「+」在此项目发起').length).toBe(2);
    // 空组组头照常计数为 0
    expect(screen.getByRole('button', { name: '折叠618 保障分组（0 个会话）' })).toBeTruthy();
  });

  it('组头「+」：新会话归属落到该项目并回欢迎台空态', () => {
    seedProjects([projA]);
    seedStore([todayRow]); // 至少一条会话：空列表走品牌空态分支（不出分组）
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    fireEvent.click(screen.getByRole('button', { name: '在「支付网关」新建会话' }));
    expect(useProjectStore.getState().activeId).toBe('proj-a');
    // 回欢迎台空态：view=sessions、清选中、抹会话深链（openWelcome 契约）
    expect(useAssetNav.getState().view).toBe('sessions');
    expect(window.location.hash).toBe('#/sessions');
    expect(useSessionStore.getState().selectedId).toBeNull();
  });

  it('组内「显示更多」：超页先折存量，点击展开本组全部', () => {
    seedProjects([projA]);
    seedStore(Array.from({ length: 7 }, (_, k) => projSession(k + 1)));
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    // 组头计数含页外存量
    expect(screen.getByRole('button', { name: '折叠支付网关分组（7 个会话）' })).toBeTruthy();
    // 只展示 6 条（新→旧：项目会话7..2），第 7 条（项目会话1）在页外
    expect(screen.queryByText('项目会话1')).toBeNull();
    expect(screen.getByText('项目会话2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '显示更多「支付网关」会话（剩余 1 个）' }));
    expect(screen.getByText('项目会话1')).toBeTruthy();
    // 展开后按钮收口
    expect(screen.queryByRole('button', { name: /显示更多/ })).toBeNull();
  });

  it('深链选中在页外：所在组自动全显，不因「显示更多」丢行', () => {
    seedProjects([projA]);
    seedStore(Array.from({ length: 7 }, (_, k) => projSession(k + 1)), 's-p1');
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    expect(screen.getByText('项目会话1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /显示更多/ })).toBeNull();
    expect(document.querySelector('[data-selected="true"]')?.textContent).toContain('项目会话1');
  });

  it('组头「编辑项目」打开弹窗；改名保存后组头标签跟随 store', async () => {
    seedProjects([projA]);
    seedStore([todayRow]);
    const { listProjects, updateProject } = await import('../../api/projects');
    const renamed = { ...projA, name: '支付网关 v2' };
    (listProjects as ReturnType<typeof vi.fn>).mockResolvedValue({ items: [renamed] });
    (updateProject as ReturnType<typeof vi.fn>).mockResolvedValue(renamed);
    render(<AntApp><SessionHistory refresh={() => {}} /></AntApp>);
    fireEvent.click(screen.getByRole('button', { name: '编辑项目「支付网关」' }));
    // 弹窗预填项目名
    const input = await screen.findByDisplayValue('支付网关');
    fireEvent.change(input, { target: { value: '支付网关 v2' } });
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await vi.waitFor(() =>
      expect(updateProject).toHaveBeenCalledWith('proj-a', { name: '支付网关 v2', description: '', color: '#e85d75' }),
    );
    // 保存成功 → refresh() 拉新清单 → 组头标签跟随
    await vi.waitFor(() =>
      expect(screen.getByRole('button', { name: /支付网关 v2分组/ })).toBeTruthy(),
    );
  });

  it('删除项目（编辑弹窗确认）后解绑会话回归未归属并刷新列表', async () => {
    seedProjects([projA]);
    const paRow = fixture({ session_id: 's-pa9', case_id: 'c-pa9', title: '网关会话九', project_id: 'proj-a', updated_at: new Date().toISOString() });
    seedStore([paRow]);
    const refresh = vi.fn();
    const { listProjects, deleteProject } = await import('../../api/projects');
    (listProjects as ReturnType<typeof vi.fn>).mockResolvedValue({ items: [] });
    (deleteProject as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'proj-a', unassigned_sessions: 1 });
    render(<AntApp><SessionHistory refresh={refresh} /></AntApp>);
    fireEvent.click(screen.getByRole('button', { name: '编辑项目「支付网关」' }));
    await screen.findByDisplayValue('支付网关');
       fireEvent.click(screen.getByRole('button', { name: /删\s*除\s*项\s*目/ }));
    // modal.confirm 二次确认（okText=删除 与编辑弹窗「删除项目」按钮同名异位，
    // 锚定确认弹窗自己的按钮面，避免误中编辑弹窗按钮）
    fireEvent.click(await screen.findByText(/^删\s*除$/, { selector: '.ant-modal-confirm-btns button span' }));
    await vi.waitFor(() => expect(deleteProject).toHaveBeenCalledWith('proj-a'));
    // 解绑会话落未归属组 + 父层 refresh 被调
    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: '折叠未归属分组（1 个会话）' })).toBeTruthy();
      expect(refresh).toHaveBeenCalled();
    });
    expect(screen.queryByRole('button', { name: /支付网关分组/ })).toBeNull();
  });
});
