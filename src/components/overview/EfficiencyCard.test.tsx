// EfficiencyCard/SVG 生成单测（M5-B2）：口径列渲染/合计行/分桶切换请求/SVG 自包含内容。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../api/usage', () => ({
  getEfficiencySVG: vi.fn(async () => '<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
  getEfficiencyReport: vi.fn(async () => ({
    days: 30,
    bucket_unit: 'day',
    generated_at: '2026-12-03T10:00:00Z',
    buckets: [
      { bucket: '2026-12-02', sessions: 4, succeeded: 3, failed: 1, cancelled: 0, success_rate: 75, tokens: 1000, cost_usd: 0.02, manual_decisions: 2, avg_duration_min: 6 },
      { bucket: '2026-12-03', sessions: 2, succeeded: 1, failed: 0, cancelled: 1, success_rate: 100, tokens: 200, cost_usd: 0, manual_decisions: 0, avg_duration_min: 4 },
    ],
    totals: { bucket: 'total', sessions: 6, succeeded: 4, failed: 1, cancelled: 1, success_rate: 80, tokens: 1200, cost_usd: 0.02, manual_decisions: 2, avg_duration_min: 5 },
    conv_modes: [{ value: 'auto', sessions: 5 }, { value: 'default', sessions: 1 }],
    policy_modes: [{ value: 'confirm', sessions: 4 }, { value: 'auto', sessions: 2 }],
    thinking_modes: [{ value: 'default', sessions: 6 }],
  })),
}));

import { getEfficiencyReport } from '../../api/usage';
import { EfficiencyCard } from './EfficiencyCard';
import { efficiencySVG } from '../../utils/efficiencySvg';
import type { EfficiencyReportView } from '../../types/api';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const renderCard = () =>
  render(
    <AntApp>
      <EfficiencyCard isAdmin />
    </AntApp>,
  );

describe('EfficiencyCard（M5-B2）', () => {
  it('分桶行 + 合计行渲染；成功率/取消/人工决策独立列可见', async () => {
    renderCard();
    expect(await screen.findByText('2026-12-02')).toBeTruthy();
    expect(screen.getByText('75.0%')).toBeTruthy();
    expect(screen.getByText('合计')).toBeTruthy();
    expect(screen.getByText('80.0%')).toBeTruthy(); // 合计成功率（已结算分母）
    expect(screen.getByText('导出 SVG')).toBeTruthy();
    // 档位分布（issue #5 评估项）：三套正交档位各自显形
    expect(screen.getByText('档位分布（窗口全量；三套档位语义正交，只回答用了多少，不作收敛依据）')).toBeTruthy();
    expect(screen.getByText('auto · 5')).toBeTruthy();
    expect(screen.getByText('confirm · 4')).toBeTruthy();
  });

  it('切换分桶粒度按新参数重拉', async () => {
    renderCard();
    await screen.findByText('2026-12-02');
    fireEvent.click(screen.getByText('周'));
    await waitFor(() => expect(getEfficiencyReport).toHaveBeenLastCalledWith(30, 'week'));
  });

  it('非 admin 不渲染（后端 admin 闸外的前端静默）', () => {
    const { container } = render(
      <AntApp>
        <EfficiencyCard isAdmin={false} />
      </AntApp>,
    );
    expect(container.querySelector('.ant-card')).toBeNull();
    expect(getEfficiencyReport).not.toHaveBeenCalled();
  });
});

describe('efficiencySVG（自包含导出）', () => {
  it('单文件 SVG：无外链/脚本，含分桶标签与口径说明', () => {
    const rep: EfficiencyReportView = {
      days: 30, bucket_unit: 'day', generated_at: '2026-12-03T10:00:00Z',
      buckets: [
        { bucket: '2026-12-02', sessions: 4, succeeded: 3, failed: 1, cancelled: 0, success_rate: 75, tokens: 1000, cost_usd: 0.02, manual_decisions: 2, avg_duration_min: 6 },
      ],
      totals: { bucket: 'total', sessions: 4, succeeded: 3, failed: 1, cancelled: 0, success_rate: 75, tokens: 1000, cost_usd: 0.02, manual_decisions: 2, avg_duration_min: 6 },
      conv_modes: [{ value: 'auto', sessions: 3 }, { value: 'deep', sessions: 1 }],
      policy_modes: [{ value: 'confirm', sessions: 4 }],
      thinking_modes: [{ value: 'default', sessions: 4 }],
    };
    const svg = efficiencySVG(rep);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain('2026-12-02');
    expect(svg).toContain('成功率 75.0%');
    expect(svg).toContain('分母=已结算');
    expect(svg).toContain('档位分布（三套正交）');
    expect(svg).toContain('auto 3 / deep 1');
    expect(svg).not.toMatch(/<script|href="http/);
  });
});