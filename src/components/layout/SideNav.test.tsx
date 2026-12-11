// SideNav 对等用例（M2b 清单 §11 壳）：品牌/新会话直发/工作台导航点击/两级壳⇄开关/
// 折叠可逆（折叠隐藏文字标签）。依赖 store 与徽标 hook 全 mock。
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../store/sessionStore', () => ({
  useSessionStore: (sel: (s: { sessions: unknown[] }) => unknown) => sel({ sessions: [] }),
}));
vi.mock('../../hooks/useApprovalBadge', () => ({ useApprovalBadge: () => 3 }));
vi.mock('./UserMenu', () => ({ UserMenu: () => <div data-testid="user-menu" /> }));
// 会话历史内联块（「收到会话下面」）：SessionHistory 挂载会拉项目/会话清单——
// 导航用例不测列表本体（SessionList.test 单测），mock 成测试桩防打真实 API。
vi.mock('./SessionList', () => ({ SessionHistory: () => <div data-testid="session-history" /> }));

import { SideNav } from './SideNav';

beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  })) as unknown as typeof window.matchMedia;
});

afterEach(cleanup);

const renderNav = (over: Partial<{ railOpen: boolean }> = {}) => {
  const onNavigate = vi.fn();
  const onCreate = vi.fn();
  const onToggleRail = vi.fn();
  const rendered = render(
    <SideNav
      view="sessions"
      onNavigate={onNavigate}
      onCreate={onCreate}
      onToggleRail={onToggleRail}
      railOpen={over.railOpen ?? false}
      refresh={vi.fn()}
    />,
  );
  return { ...rendered, onNavigate, onCreate, onToggleRail };
};

describe('SideNav（M2b 对等）', () => {
  it('品牌+工作台导航渲染；点「需求」导航、点「新会话」直发', () => {
    const { onNavigate, onCreate } = renderNav();
    expect(screen.getByText('扁鹊 · 智能')).toBeTruthy();
    expect(screen.getByText('工作台')).toBeTruthy();
    fireEvent.click(screen.getByText('需求'));
    expect(onNavigate).toHaveBeenCalledWith('requirements');
    fireEvent.click(screen.getByText('新会话'));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it('会话项 ⇄ 开关带语义 aria-label（railOpen 双态）', () => {
    const { onToggleRail } = renderNav({ railOpen: true });
    const btn = screen.getByRole('button', { name: '收起会话历史栏' });
    fireEvent.click(btn);
    expect(onToggleRail).toHaveBeenCalledTimes(1);
  });

  it('会话历史内联块随 railOpen 出现/消失（收到会话下面）', () => {
    const { unmount } = renderNav({ railOpen: true });
    expect(screen.getByTestId('session-history')).toBeTruthy();
    unmount();
    renderNav({ railOpen: false });
    expect(screen.queryByTestId('session-history')).toBeNull();
  });

  it('折叠后文字标签隐藏、再展开恢复（偏好可逆）', () => {
    renderNav();
    expect(screen.getByText('需求')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '收起或展开侧栏' }));
    expect(screen.queryByText('需求')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '收起或展开侧栏' }));
    expect(screen.getByText('需求')).toBeTruthy();
  });
});