// @vitest-environment jsdom
// 定时任务一级页：三 Tab 路由（#/schedules / ?tab=triggers / ?tab=executions）+ 页头槽发布。
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../automation/AutomationsView', () => ({
  AutomationsView: () => <div>jobs-panel</div>,
}));
vi.mock('../automation/AutomationExecutionsPanel', () => ({
  AutomationExecutionsPanel: () => <div>executions-panel</div>,
}));
vi.mock('../automation/RequirementTriggersPanel', () => ({
  RequirementTriggersPanel: () => <div>triggers-panel</div>,
}));

import { SchedulesView } from './SchedulesView';
import { usePageHeaderStore } from '../../store/pageHeaderStore';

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
  window.location.hash = '';
  usePageHeaderStore.getState().clear('schedules');
});

describe('SchedulesView', () => {
  it('缺省渲染定时任务面，并发布页头双 Tab', () => {
    window.location.hash = '#/schedules';
    render(<SchedulesView />);
    expect(screen.getByText('jobs-panel')).toBeTruthy();
    const state = usePageHeaderStore.getState();
    expect(state.owner).toBe('schedules');
    expect(state.actions).toBeTruthy();
  });

  it('?tab=triggers 渲染 LOOP 触发面（需求自动派发触发配置）', () => {
    window.location.hash = '#/schedules?tab=triggers';
    render(<SchedulesView />);
    expect(screen.getByText('triggers-panel')).toBeTruthy();
  });

  it('?tab=executions 渲染执行记录面', () => {
    window.location.hash = '#/schedules?tab=executions';
    render(<SchedulesView />);
    expect(screen.getByText('executions-panel')).toBeTruthy();
  });

  it('hashchange 切回定时任务面', async () => {
    window.location.hash = '#/schedules?tab=executions';
    render(<SchedulesView />);
    expect(screen.getByText('executions-panel')).toBeTruthy();
    act(() => {
      window.location.hash = '#/schedules';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByText('jobs-panel')).toBeTruthy();
  });
});
