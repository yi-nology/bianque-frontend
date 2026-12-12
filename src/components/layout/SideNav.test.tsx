// 两级壳对等用例（LoopForge P0「全面抄袭页面布局」）：SideNav=56px 图标 rail
// （导航图标 aria-label 单源/新会话直发/⇄ 展开入口随 railOpen 出没）；
// HistoryColumn=第二列（品牌词+⇄ 收起+SessionHistory+开合）。依赖 store 与
// 徽标 hook 全 mock；SessionList mock 成测试桩（SessionHistory 挂载会拉清单）。
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../store/sessionStore', () => ({
  useSessionStore: (sel: (s: { sessions: unknown[] }) => unknown) => sel({ sessions: [] }),
}));
vi.mock('../../hooks/useApprovalBadge', () => ({ useApprovalBadge: () => 3 }));
vi.mock('./UserMenu', () => ({ UserMenu: () => <div data-testid="user-menu" /> }));
vi.mock('./SessionList', () => ({
  SessionHistory: ({ refresh }: { refresh: () => void }) => (
    <div data-testid="session-history" data-has-refresh={typeof refresh === 'function' ? '1' : '0'} />
  ),
}));

import { SideNav } from './SideNav';
import { HistoryColumn } from './HistoryColumn';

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

const renderRail = (over: Partial<{ railOpen: boolean }> = {}) => {
  const onNavigate = vi.fn();
  const onCreate = vi.fn();
  const onToggleRail = vi.fn();
  render(
    <SideNav
      view="sessions"
      onNavigate={onNavigate}
      onCreate={onCreate}
      railOpen={over.railOpen ?? false}
      onToggleRail={onToggleRail}
    />,
  );
  return { onNavigate, onCreate, onToggleRail };
};

describe('SideNav（两级壳 P0：56px 图标 rail）', () => {
  it('工作台导航以 aria-label 渲染（rail 无文字标签）；点「需求」导航、点「新会话」直发', () => {
    const { onNavigate, onCreate } = renderRail();
    // rail 形态恒为图标：文字标签不出现在 DOM（无障碍名走 aria-label）。
    expect(screen.queryByText('需求')).toBeNull();
    expect(screen.getByRole('button', { name: '需求' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '总览' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '需求' }));
    expect(onNavigate).toHaveBeenCalledWith('requirements');
    fireEvent.click(screen.getByRole('button', { name: '新会话' }));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it('「会话」项右侧 ⇄ 展开入口只在列收起时出现（列打开后入口移入列头）', () => {
    const { onToggleRail } = renderRail({ railOpen: false });
    const btn = screen.getByRole('button', { name: '展开会话历史栏' });
    fireEvent.click(btn);
    expect(onToggleRail).toHaveBeenCalledTimes(1);
    cleanup();
    renderRail({ railOpen: true });
    expect(screen.queryByRole('button', { name: '展开会话历史栏' })).toBeNull();
  });
});

describe('HistoryColumn（两级壳 P0：会话历史第二列）', () => {
  const renderCol = (open: boolean) => {
    const onToggle = vi.fn();
    const refresh = vi.fn();
    render(<HistoryColumn open={open} onToggle={onToggle} refresh={refresh} />);
    return { onToggle, refresh };
  };

  it('open=true：品牌词 + ⇄ 收起 + SessionHistory（refresh 透传）', () => {
    renderCol(true);
    expect(screen.getByText('扁鹊 · 智能')).toBeTruthy();
    expect(screen.getByTestId('session-history').getAttribute('data-has-refresh')).toBe('1');
    expect(screen.getByRole('button', { name: '收起会话历史栏' })).toBeTruthy();
  });

  it('⇄ 收起触发 onToggle；open=false 整列不渲染', () => {
    const { onToggle } = renderCol(true);
    fireEvent.click(screen.getByRole('button', { name: '收起会话历史栏' }));
    expect(onToggle).toHaveBeenCalledTimes(1);
    cleanup();
    renderCol(false);
    expect(screen.queryByTestId('session-history')).toBeNull();
    expect(screen.queryByText('扁鹊 · 智能')).toBeNull();
  });
});
