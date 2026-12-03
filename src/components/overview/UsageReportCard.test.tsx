// UsageReportCard 对等用例（M2b 清单 §4 用量报表）：admin 可见→四段切换（日/创建者/团队/模型）
// + CSV 导出钮；无权限/失败静默隐藏（卡不出现即语义）。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../api/usage', async (orig) => ({
  ...(await orig<typeof import('../../api/usage')>()),
  getUsageReport: vi.fn(async () => ({
    days: 7,
    generated_at: '2026-12-02T00:00:00Z',
    daily: [
      { date: '2026-12-01', sessions: 2, failed: 1, duration_min: 12, prompt_tokens: 1200, completion_tokens: 800, cost_usd: 0.02 },
    ],
    by_creator: [{ creator: 'alice', sessions: 2, prompt_tokens: 1200, completion_tokens: 800, cost_usd: 0.02 }],
    by_model: [{ model: 'mystery-model', calls: 2, prompt_tokens: 10, completion_tokens: 10, avg_ms: 0, cost_usd: 0, unpriced_calls: 2 }],
    by_team: [],
    unpriced_calls: 2,
  })),
}));
vi.mock('../../store/authStore', () => ({ useAuthStore: (sel: (s: { role: string }) => unknown) => sel({ role: 'admin' }) }));
vi.mock('../../hooks/useTeamInfos', () => ({ useTeamInfos: () => [], toTeamOptions: () => [] }));

import { getUsageReport } from '../../api/usage';
import { UsageReportCard } from './UsageReportCard';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('UsageReportCard（M2b 对等）', () => {
  it('admin 渲染日段并可按创建者切段；导出 CSV 钮随数据出现', async () => {
    render(
      <AntApp>
        <UsageReportCard isAdmin />
      </AntApp>,
    );
    expect(await screen.findByText('2026-12-01')).toBeTruthy();
    expect(getUsageReport).toHaveBeenCalledWith(7, '');
    expect(screen.getByRole('button', { name: /导出 CSV/ })).toBeTruthy();
    expect(screen.getByText('导出 CSV')).toBeTruthy();
    // 切「创建者」段：by_creator 行出现
    const seg = [...document.querySelectorAll('.ant-segmented-item')].find((e) => e.textContent?.includes('创建者'));
    (seg as HTMLElement).click();
    expect(await screen.findByText('alice')).toBeTruthy();
  });

  it('无权限（非 admin 且无团队）整卡不渲染（静默语义）', () => {
    const { container } = render(
      <AntApp>
        <UsageReportCard isAdmin={false} />
      </AntApp>,
    );
    expect(container.querySelector('.ant-card')).toBeNull();
    expect(getUsageReport).not.toHaveBeenCalled();
  });

  it('未配价口径显形：头部缺口 tag + 模型行未配价计数（≠免费）', async () => {
    render(
      <AntApp>
        <UsageReportCard isAdmin />
      </AntApp>,
    );
    expect(await screen.findByText('2026-12-01')).toBeTruthy();
    expect(screen.getByText(/未配价调用 2（成本缺口）/)).toBeTruthy();
    const seg = [...document.querySelectorAll('.ant-segmented-item')].find((e) => e.textContent?.includes('模型'));
    (seg as HTMLElement).click();
    expect(await screen.findByText('mystery-model')).toBeTruthy();
    expect(screen.getAllByText('2').length).toBeGreaterThan(0); // calls 列 + 未配价 tag 各一处
    expect(screen.getByText('未配价')).toBeTruthy();
  });
});
