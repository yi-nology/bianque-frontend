// 只读分享页对等用例（M2b，G34 缺口补齐）：token 解析→只读会话装配、分享 JWT 注入
// 规则（匿名才注入/已登录不覆盖）、失败面话术。子视图打桩，只锁 ShareView 接线。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../api/sessions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/sessions')>();
  // selectSession 详情重拉走 getSession：给成功回包，ShareView 才会离开 Spin 分支。
  return { ...actual, resolveSessionShare: vi.fn(), getSession: vi.fn() };
});
vi.mock('../../hooks/useSessionEvents', () => ({ useSessionEvents: vi.fn() }));
vi.mock('./SessionHeader', () => ({
  SessionHeader: (p: { readonly?: boolean }) => <div data-testid="header" data-readonly={String(!!p.readonly)} />,
}));
vi.mock('./TargetPendingCard', () => ({
  TargetPendingCard: (p: { readonly?: boolean }) => <div data-testid="target" data-readonly={String(!!p.readonly)} />,
}));
vi.mock('../timeline/EventTimeline', () => ({
  EventTimeline: (p: { readonly?: boolean }) => <div data-testid="timeline" data-readonly={String(!!p.readonly)} />,
}));

import { getSession, resolveSessionShare } from '../../api/sessions';
import { useSessionStore } from '../../store/sessionStore';
import { ShareView } from './ShareView';

const session = () =>
  ({
    session_id: 's1', case_id: '', status: 'running', title: '磁盘告警', host: 'h1', cluster: '',
    final_report: '', entry: '', current_step: '', owner: '', trace_id: '',
    prompt_tokens: 0, completion_tokens: 0, llm_calls: 0, cost_usd: 0,
    pinned_expert: '', policy_mode: '', thinking: '', auto_continues: 0,
    goal_status: '', goal_iteration: 0, goal_next_action: '',
    memory_summary: '', memory_pendings: 0, conv_mode: '', target_pending: false,
    pending_question: '', pending_options: '', custom_instruction: '',
  }) as never;

afterEach(() => cleanup());
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useSessionStore.setState({ session: null } as never);
  vi.mocked(getSession).mockResolvedValue({ session: session(), steps: [] } as never);
});

describe('ShareView 只读分享', () => {
  it('匿名持有者：注入 resolve 签发的只读分享 JWT，子视图全 readonly', async () => {
    useSessionStore.setState({ session: session() } as never);
    vi.mocked(resolveSessionShare).mockResolvedValue({ session_id: 's1', share_token: 'jwt-share' } as never);
    render(<ShareView token="tok-1" />);
    expect(await screen.findByText(/只读分享：可查看该会话的时间线与报告/)).toBeTruthy();
    // resolve → selectSession → getSession 回包后子视图才装配
    expect(await screen.findByTestId('header')).toBeTruthy();
    await waitFor(() => expect(resolveSessionShare).toHaveBeenCalledWith('tok-1'));
    await waitFor(() => expect(localStorage.getItem('bianque_token')).toBe('jwt-share'));
    expect(screen.getByTestId('header').getAttribute('data-readonly')).toBe('true');
    expect(screen.getByTestId('target').getAttribute('data-readonly')).toBe('true');
    expect(screen.getByTestId('timeline').getAttribute('data-readonly')).toBe('true');
  });

  it('已登录用户：保留自己的 token，不被分享 JWT 覆盖', async () => {
    localStorage.setItem('bianque_token', 'user-token');
    useSessionStore.setState({ session: session() } as never);
    vi.mocked(resolveSessionShare).mockResolvedValue({ session_id: 's1', share_token: 'jwt-share' } as never);
    render(<ShareView token="tok-2" />);
    await waitFor(() => expect(resolveSessionShare).toHaveBeenCalledWith('tok-2'));
    expect(localStorage.getItem('bianque_token')).toBe('user-token');
  });

  it('分享不存在/已撤销：失败面话术直出（不再转圈）', async () => {
    vi.mocked(resolveSessionShare).mockRejectedValue(new Error('404 分享不存在'));
    render(<ShareView token="dead" />);
    // errMsg 优先透出原始 message（'404 分享不存在'）；fallback 文案只在无 message 时出现
    expect(await screen.findByText(/分享不存在/)).toBeTruthy();
  });

  it('解析中：加载态（Spin），不误报错误', () => {
    vi.mocked(resolveSessionShare).mockReturnValue(new Promise(() => {}));
    const { container } = render(<ShareView token="slow" />);
    expect(container.querySelector('.ant-spin')).toBeTruthy();
    expect(screen.queryByText(/分享不存在或已撤销/)).toBeNull();
  });
});