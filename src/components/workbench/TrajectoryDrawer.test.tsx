// TrajectoryDrawer 对等用例（M2b 清单 §1 轨迹抽屉）：抽屉开关由 workbenchStore 单源；
// 正文与对话流同源（sessionStore.events）——空事件给引导文案，关闭即释放。
// 投影层（trajectoryModel/trajectory/observationTrajectory）已有黄金用例，此处补容器接线。
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const setTrajectoryOpen = vi.fn();
vi.mock('../../store/workbenchStore', () => ({
  MOBILE_BREAKPOINT: 767,
  useWorkbenchStore: (sel: (s: { trajectoryOpen: boolean; setTrajectoryOpen: typeof setTrajectoryOpen }) => unknown) =>
    sel({ trajectoryOpen: true, setTrajectoryOpen }),
}));
vi.mock('../../store/sessionStore', () => ({
  useSessionStore: (sel: (s: { events: unknown[] }) => unknown) => sel({ events: [] }),
}));

import { TrajectoryDrawer } from './TrajectoryDrawer';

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

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('TrajectoryDrawer（M2b 对等）', () => {
  it('打开渲染「运行轨迹」抽屉；空事件给引导文案', () => {
    render(<TrajectoryDrawer sessionId="sess-1" />);
    expect(screen.getByText('运行轨迹')).toBeTruthy();
    expect(screen.getByText(/尚无事件/)).toBeTruthy();
  });

  it('未选会话给独立空态（不是「尚无事件」误报）', () => {
    render(<TrajectoryDrawer sessionId="" />);
    expect(screen.getByText(/未选择会话/)).toBeTruthy();
  });

  it('关闭走 store 单源 setTrajectoryOpen(false)', () => {
    render(<TrajectoryDrawer sessionId="sess-1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(setTrajectoryOpen).toHaveBeenCalledWith(false);
  });
});