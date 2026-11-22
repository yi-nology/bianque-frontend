// ⌘K 命令面板段式重构测试（批六四八）：空查询三分区标题直列 / 导航段限量+「更多」
// 展开 / 会话行未读蓝点。store 用真实 zustand（setState 注入夹具），assetNavStore
// mock（navigate/openSession 副作用面）。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, act, fireEvent } from '@testing-library/react';
import { CommandPalette } from './CommandPalette';
import { useSessionStore } from '../../store/sessionStore';
import type { SessionSummaryView } from '../../types/api';

const openSession = vi.fn();
vi.mock('../../store/assetNavStore', () => ({
  useAssetNav: (sel: (s: Record<string, unknown>) => unknown) =>
    sel({ navigate: vi.fn(), openSession, openWelcome: vi.fn() }),
}));

function fixture(over: Partial<SessionSummaryView>): SessionSummaryView {
  return {
    session_id: 's-x',
    case_id: 'case-x',
    status: 'succeeded',
    title: '会话',
    host: '',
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

afterEach(() => {
  cleanup();
});

function mountPalette() {
  return render(<CommandPalette />);
}

describe('⌘K 段式重构（批六四八）', () => {
  it('空查询三分区直列：段标题 导航/操作/会话 都出现', () => {
    act(() => {
      useSessionStore.setState({ sessions: [fixture({ session_id: 's1', title: '最近会话' })] });
    });
    const { container } = mountPalette();
    // 面板默认关闭，组件只在 open 时渲染 Modal 内容——⌘K 打开经 useHotkeys；
    // jsdom 直发 mod+k 事件经统一注册中心成本高，这里直接断言关闭态不渲染后，
    // 用 store 无关的组件内部态不可达 ⇒ 改为挂键盘事件模拟（useHotkeys 监听 window）。
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(screen.getByText('导航')).toBeTruthy();
    expect(screen.getByText('操作')).toBeTruthy();
    // 「会话」与胶囊 tab 同名：段标题+tab 至少两处命中（tab 是第三个，历史 chips 无关）
    expect(screen.getAllByText('会话').length).toBeGreaterThanOrEqual(2);
    void container;
  });

  it('导航段限量：11 条导航命令只显 3 条 + 「更多」行，点击展开全量', () => {
    mountPalette();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(screen.getAllByText('打开总览').length).toBe(1);
    expect(screen.getByText(/更多/)).toBeTruthy();
    fireEvent.click(screen.getByText(/更多/));
    expect(screen.getByText('打开设置')).toBeTruthy(); // 展开后末条可见
  });

  it('会话行未读蓝点：unread 会话渲染徽标，已读不渲染', () => {
    act(() => {
      useSessionStore.setState({
        sessions: [
          fixture({ session_id: 's-u', title: '未读诊断', unread: true }),
          fixture({ session_id: 's-r', title: '已读诊断' }),
        ],
      });
    });
    mountPalette();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const unreadRow = screen.getByText('未读诊断').closest('div[data-active]');
    expect(unreadRow?.querySelector('.ant-badge')).toBeTruthy();
    const readRow = screen.getByText('已读诊断').closest('div[data-active]');
    expect(readRow?.querySelector('.ant-badge')).toBeFalsy();
  });
});
