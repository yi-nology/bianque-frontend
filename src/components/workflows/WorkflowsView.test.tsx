// 工作流统一页冒烟（批次一百七十二建，一百七十四扩运行 Tab；LF 对齐轮删定时任务 Tab）：
// 两 Tab 渲染 + tab 事实源=hash ?tab= + 旧 ?tab=schedules 深链重定向到独立定时任务页。
// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';

vi.mock('../../api/chains', () => ({
  listChains: vi.fn().mockResolvedValue({ chains: [] }),
  getChainAlertRoutes: vi.fn().mockResolvedValue({ routes: [] }),
  getChainRuns: vi.fn().mockResolvedValue({ runs: [] }),
  listStaleChainImpacts: vi.fn().mockResolvedValue({ impacts: [] }),
  setChainEnabled: vi.fn(),
  deleteChain: vi.fn(),
  runChain: vi.fn(),
}));

import { WorkflowsView } from './WorkflowsView';
import { usePageHeaderStore } from '../../store/pageHeaderStore';

const flush = () => new Promise((r) => setTimeout(r, 0));

// Tab 切换器发布到**页面标题行**（octop PageShell 的 pathTabs 槽）⇒ 视图自身不渲染它，
// 测试要把发布出来的那份挂出来再点。
function mountHeaderActions() {
  const actions = usePageHeaderStore.getState().actions;
  if (!actions) throw new Error('视图未向标题行发布 Tab 切换器');
  render(<>{actions}</>);
}

beforeEach(() => {
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent() { return false; },
  })) as unknown as typeof window.matchMedia;
  window.location.hash = '#/workflows';
});

afterEach(() => {
  cleanup();
  window.location.hash = '';
});

describe('WorkflowsView', () => {
  it('缺省渲染工作流 Tab（flows）', async () => {
    render(<WorkflowsView />);
    await flush();
    expect(screen.getByText('新建工作流')).toBeTruthy();
    expect(screen.queryByText('新建定时任务')).toBeNull();
  });

  it('Tab 切换器发布到页面标题行槽，且只剩工作流/运行记录', async () => {
    render(<WorkflowsView />);
    await flush();
    expect(usePageHeaderStore.getState().actions).toBeTruthy();
    mountHeaderActions();
    expect(screen.getByText('工作流')).toBeTruthy();
    expect(screen.getByText('运行记录')).toBeTruthy();
    expect(screen.queryByText('定时任务')).toBeNull();
  });

  it('切「运行记录」写 hash ?tab=runs 并挂载统一运行视图', async () => {
    render(<WorkflowsView />);
    await flush();
    mountHeaderActions();
    fireEvent.click(screen.getByText('运行记录'));
    expect(window.location.hash).toBe('#/workflows?tab=runs');
    await flush();
    expect(document.body.textContent).toContain('全部工作流的运行');
    expect(document.body.textContent).not.toContain('新建工作流');
  });

  it('旧 ?tab=schedules 深链重定向到独立页 #/schedules', async () => {
    window.location.hash = '#/workflows?tab=schedules';
    render(<WorkflowsView />);
    await flush();
    expect(window.location.hash).toBe('#/schedules');
  });

  it('旧 ?tab=schedules&edit= 深链保留 edit 参数', async () => {
    window.location.hash = '#/workflows?tab=schedules&edit=auto-1';
    render(<WorkflowsView />);
    await flush();
    expect(window.location.hash).toBe('#/schedules?edit=auto-1');
  });
});
