// 交付分析卡：四段漏斗 + 负责人/来源/工作流/明细 Tab（LoopForge 统计·交付对齐）。
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../api/requirements', () => ({
  getDeliveryAnalytics: vi.fn(async () => ({
    days: 30,
    generated_at: '2026-12-08T00:00:00Z',
    funnel: { total: 10, dispatched: 7, succeeded: 5, delivered: 4, reopened: 1 },
    by_owner: [{ owner: 'alice', total: 6, in_progress: 2, delivered: 3, delivery_pct: 50 }],
    by_source: [{ source: 'manual', total: 8, dispatched: 6, delivered: 3 }],
    by_chain: [{ chain_slug: 'workflow/custom/a', total: 5, dispatched: 5, succeeded: 4, delivered: 3, delivery_pct: 60 }],
    details: [{
      id: 1, title: '磁盘巡检自动化', owner: 'alice', status: 'done', delivery_state: 'delivered',
      source_type: 'manual', chain_slug: 'workflow/custom/a', latest_session_state: 'succeeded',
      session_count: 2, updated_at: '2026-12-08T00:00:00Z',
    }],
  })),
}));

import { DeliveryAnalyticsCard } from './DeliveryAnalyticsCard';
import { useAuthStore } from '../../store/authStore';

const renderCard = () =>
  render(
    <AntApp>
      <DeliveryAnalyticsCard />
    </AntApp>,
  );

describe('DeliveryAnalyticsCard', () => {
  beforeAll(() => {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
      dispatchEvent() { return false; },
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    cleanup();
    useAuthStore.setState({ role: 'anonymous', identity: 'anon' });
  });

  it('管理员：四段漏斗与明细 Tab 渲染', async () => {
    useAuthStore.setState({ role: 'admin', identity: 'admin' });
    renderCard();
    expect(await screen.findByText('交付分析（近 30 天）')).toBeTruthy();
    for (const label of ['需求', '已派发', '执行成功', '已交付']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(screen.getByText('负责人 1')).toBeTruthy();
    expect(screen.getByText('工作流 1')).toBeTruthy();
  });

  it('匿名不渲染', () => {
    const { container } = renderCard();
    expect(container.querySelector('.ant-card')).toBeNull();
  });
});
