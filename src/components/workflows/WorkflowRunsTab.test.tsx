// 统一运行视图冒烟（批次一百七十四）：全局运行主表带所属工作流 slug 列；定时触发簿记
// 段仅在有异常拍（skipped/failed）时显形。
// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('../../api/chains', () => ({
  getChainRuns: vi.fn().mockResolvedValue({
    runs: [
      {
        session_id: 'sess-1', case_id: 'c1', status: 'failed', title: 'IO 排查', host: 'web-1',
        updated_at: '2026-10-06T10:00:00Z', prompt_tokens: 100, completion_tokens: 50, llm_calls: 2,
        cost_usd: 0, pinned_expert: 'workflow/custom/io',
      },
      {
        session_id: 'sess-2', case_id: 'c2', status: 'succeeded', title: '巡检', host: '',
        updated_at: '2026-10-06T09:00:00Z', prompt_tokens: 0, completion_tokens: 0, llm_calls: 0,
        cost_usd: 0, pinned_expert: 'workflow/custom/patrol',
      },
    ],
    total: 2,
    status_counts: { failed: 1, succeeded: 1 },
  }),
  listChains: vi.fn().mockResolvedValue({ chains: [] }),
}));
vi.mock('../../api/automations', () => ({
  listAutomations: vi.fn().mockResolvedValue({
    automations: [{ id: 'auto-1', title: '每天巡检' }],
  }),
  listAutomationRuns: vi.fn().mockResolvedValue({
    runs: [{ id: 'r1', automation_id: 'auto-1', status: 'skipped_overlap', error: '上一拍未结束', created_at: '2026-10-06T09:00:00Z' }],
  }),
}));

import * as chainsApi from '../../api/chains';
import * as autoApi from '../../api/automations';
import { WorkflowRunsTab, chainOptionsOf, filterChainRuns, runCostText, runMetrics, runMatchesFilter } from './WorkflowRunsTab';

beforeEach(() => {
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent() { return false; },
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => cleanup());

describe('WorkflowRunsTab', () => {
  it('主表渲染全局运行并透出所属工作流 slug，失败筛选胶囊计数正确', async () => {
    render(<WorkflowRunsTab />);
    expect(await screen.findByText('workflow/custom/io')).toBeTruthy();
    expect(screen.getByText('workflow/custom/patrol')).toBeTruthy();
    expect(screen.getByText('失败 1')).toBeTruthy();
  });

  it('有异常拍时显形定时触发簿记段并带规则名', async () => {
    render(<WorkflowRunsTab />);
    expect(await screen.findByText('定时触发簿记')).toBeTruthy();
    expect(screen.getByText('每天巡检')).toBeTruthy();
    expect(screen.getByText('跳过·重叠')).toBeTruthy();
  });
});

// 批618：主表筛选纯函数（状态 + 工作流双维）与工作流候选提取。
describe('filterChainRuns / chainOptionsOf（批618）', () => {
  const rows = [
    { session_id: 's1', status: 'failed', pinned_expert: 'workflow/custom/io' },
    { session_id: 's2', status: 'succeeded', pinned_expert: 'workflow/custom/patrol' },
    { session_id: 's3', status: 'running', pinned_expert: '' },
    { session_id: 's4', status: 'failed', pinned_expert: 'workflow/custom/io' },
  ] as never[];

  it('状态 + 工作流双维筛选；空串=不筛', () => {
    expect(filterChainRuns(rows, 'all', '').length).toBe(4);
    expect(filterChainRuns(rows, 'failed', '').map((r) => r.session_id)).toEqual(['s1', 's4']);
    expect(filterChainRuns(rows, 'all', 'workflow/custom/io').map((r) => r.session_id)).toEqual(['s1', 's4']);
    expect(filterChainRuns(rows, 'failed', 'workflow/custom/io').map((r) => r.session_id)).toEqual(['s1', 's4']);
    expect(filterChainRuns(rows, 'failed', 'workflow/custom/patrol')).toEqual([]);
  });

  it('工作流候选：去重 + 排序 + 空 slug 不进候选', () => {
    expect(chainOptionsOf(rows)).toEqual([
      { value: 'workflow/custom/io', label: 'workflow/custom/io' },
      { value: 'workflow/custom/patrol', label: 'workflow/custom/patrol' },
    ]);
  });
});

// 批623：空态引导语（此前只有图标，用户不知道这页是什么面）。
describe('空态（批623）', () => {
  it('无运行记录时显示一句引导文案', async () => {
    vi.mocked(chainsApi.getChainRuns).mockResolvedValueOnce({ runs: [] } as never);
    vi.mocked(autoApi.listAutomationRuns).mockResolvedValueOnce({ runs: [] } as never);
    render(<WorkflowRunsTab />);
    expect(await screen.findByText(/还没有运行记录/)).toBeTruthy();
  });
});


// 2026-12 对标 LoopForge：指标与行用量纯函数（成功率只算终态；Token 含运行中）。
describe('runMetrics / runCostText / runMatchesFilter', () => {
  const rows = [
    { status: 'succeeded', prompt_tokens: 100, completion_tokens: 50, llm_calls: 2, cost_usd: 0.01, cost_status: 'estimated' },
    { status: 'failed', prompt_tokens: 10, completion_tokens: 5, llm_calls: 1, cost_usd: 0, cost_status: 'unknown' },
    { status: 'running', prompt_tokens: 20, completion_tokens: 5, llm_calls: 1, cost_usd: 0 },
  ] as never[];
  it('成功率只统计终态；token 累计含运行中', () => {
    expect(runMetrics(rows)).toEqual({ rate: '50%', tokens: 190 });
  });
  it('无终态时成功率为 —', () => {
    expect(runMetrics([{ status: 'running', prompt_tokens: 1, completion_tokens: 1 }] as never).rate).toBe('—');
  });
  it('行用量按定价口径：未知成本透出「成本未知」而不是 $0', () => {
    expect(runCostText(rows[1] as never)).toContain('成本未知');
    expect(runCostText(rows[0] as never)).toContain('≈$0.01');
    expect(runCostText({ llm_calls: 0 } as never)).toBe('');
  });
  it('筛选分组：paused/queued 独立成组，failed 含 timed_out', () => {
    expect(runMatchesFilter({ status: 'paused' } as never, 'paused')).toBe(true);
    expect(runMatchesFilter({ status: 'paused' } as never, 'running')).toBe(false);
    expect(runMatchesFilter({ status: 'created' } as never, 'queued')).toBe(true);
    expect(runMatchesFilter({ status: 'timed_out' } as never, 'failed')).toBe(true);
    expect(runMatchesFilter({ status: 'succeeded' } as never, 'waiting')).toBe(false);
  });
});
