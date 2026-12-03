// 运行历史组件（批681 提取）：结果胶囊 + 补跑标记渲染冒烟。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { App as AntApp } from 'antd';

const storeState = {
  loadRuns: vi.fn(),
};
vi.mock('../../store/workflowsStore', () => ({
  useWorkflowsStore: (sel: (s: typeof storeState) => unknown) => sel(storeState),
}));

import { AutomationRunHistory } from './AutomationRunHistory';

beforeEach(() => {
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
  vi.clearAllMocks();
  storeState.loadRuns.mockResolvedValue([
    {
      id: 1,
      automation_id: 'a1',
      fire_ts: '2026-11-25T01:00:00Z',
      created_at: '2026-11-25T01:20:00Z',
      manual: false,
      status: 'created',
      outcome: 'failed',
      session_id: 's1',
      error: '',
      trace_id: '0123456789abcdef0123456789abcdef',
    },
  ]);
});

afterEach(() => cleanup());

describe('AutomationRunHistory（批681）', () => {
  it('渲染失败结果与补跑标记', async () => {
    render(
      <AntApp>
        <AutomationRunHistory automationId="a1" onOpenSession={() => undefined} />
      </AntApp>,
    );
    expect(await screen.findByText('失败')).toBeTruthy();
    expect(await screen.findByText('补跑')).toBeTruthy();
    // M6：trace 列显形（截断展示，完整值经复制按钮取）
    expect(await screen.findByText('0123456789…')).toBeTruthy();
  });
});