// P3 独立运行详情页冒烟（LF run-approval 图对位）：深链 id 解析 → 返回条/标题/元数据
// chip；返回键回运行记录 Tab（?tab=runs）；缺 id 引导态。内容体复用 RunDetailDrawer
// page 形态（其行为面由 RunDetailDrawer.test 16 例单测，此处不重复）。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../utils/clipboard', () => ({ copyText: vi.fn(() => Promise.resolve()) }));
vi.mock('../../api/sessions', () => ({
  getSession: vi.fn().mockResolvedValue({ session: { session_id: 's123', status: 'succeeded' } }),
  listEventsBefore: vi.fn().mockResolvedValue({ events: [], scanned: 0, truncated: false }),
  listSessionNodes: vi.fn().mockResolvedValue({ session_id: 's123', nodes: [] }),
  listSessionNodeEvents: vi.fn().mockResolvedValue({ events: [] }),
  getSessionNode: vi.fn(),
  rerunSessionNode: vi.fn(),
  pauseSession: vi.fn(),
  resumeSession: vi.fn(),
  cancelSession: vi.fn(),
  replaySession: vi.fn(),
}));

import { RunDetailPage } from './RunDetailPage';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.location.hash = '';
});

describe('RunDetailPage（P3 独立运行页）', () => {
  it('深链 id 解析 → 返回条 + 标题 + 元数据 chip；返回键回运行记录 Tab', async () => {
    window.location.hash = '#/rundetail/s123';
    render(
      <AntApp>
        <RunDetailPage />
      </AntApp>,
    );
    expect(screen.getByRole('button', { name: /返回/ })).toBeTruthy();
    expect(screen.getByText('运行详情 · s123')).toBeTruthy();
    // 元数据 chip 行带 Run id（LF run-approval 对位）；正文另有同名片段 ⇒ 断言收窄到头部。
    const head = document.querySelector('.run-detail-page-head');
    expect(head?.textContent ?? '').toContain('s123');
    fireEvent.click(screen.getByRole('button', { name: /返回/ }));
    expect(window.location.hash).toBe('#/workflows?tab=runs');
  });

  it('缺 id → 引导态（不硬渲染详情体）', () => {
    window.location.hash = '#/rundetail';
    render(
      <AntApp>
        <RunDetailPage />
      </AntApp>,
    );
    expect(screen.getByText(/缺少运行标识/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /返回/ })).toBeNull();
  });
});
