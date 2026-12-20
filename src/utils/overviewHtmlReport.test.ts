// buildUsageReportHTML 单测：头部元信息/汇总 chips/四张表渲染/空段回落文案/转义。
import { describe, expect, it } from 'vitest';
import { buildUsageReportHTML } from './overview';

const report = {
  days: 7,
  generated_at: '2026-12-20T10:00:00Z',
  daily: [{ date: '2026-12-19', sessions: 3, failed: 1, duration_min: 4.2, prompt_tokens: 100, completion_tokens: 50, cost_usd: 0.123 }],
  by_creator: [{ creator: 'alice', sessions: 3, prompt_tokens: 100, completion_tokens: 50, cost_usd: 0.123 }],
  by_model: [{ model: 'gpt-x', calls: 5, avg_ms: 900, prompt_tokens: 100, completion_tokens: 50, cost_usd: 0.123, unpriced_calls: 0 }],
  by_team: [],
  unpriced_calls: 2,
};

describe('buildUsageReportHTML', () => {
  it('自包含 HTML：头部/chips/表都在', () => {
    const html = buildUsageReportHTML(report);
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('窗口 7 天');
    expect(html).toContain('未配价调用 2 次');
    expect(html).toContain('按日');
    expect(html).toContain('按创建者');
    expect(html).toContain('按团队');
    expect(html).toContain('按模型');
    expect(html).toContain('2026-12-19');
  });

  it('空段回落「窗口内无数据」；HTML 转义防注入', () => {
    const html = buildUsageReportHTML({ ...report, by_team: [], daily: [] });
    expect(html).toContain('窗口内无数据');
    const xss = buildUsageReportHTML({ ...report, by_creator: [{ creator: '<img src=x onerror=alert(1)>', sessions: 1, prompt_tokens: 0, completion_tokens: 0, cost_usd: 0 }] });
    expect(xss).not.toContain('<img src=x');
    expect(xss).toContain('&lt;img');
  });
});
