// 定时任务列表纯模型单测（批681）：搜索/排序/健康条/补跑/批量。
import { describe, expect, it, vi } from 'vitest';
import {
  filterAutomations,
  healthDots,
  isLateRun,
  runBulk,
  sortAutomations,
} from './automationListModel';
import type { AutomationRunView, AutomationView } from '../../types/api';

const auto = (p: Partial<AutomationView>): AutomationView => ({
  id: 'a',
  title: 't',
  enabled: true,
  trigger_type: 'cron',
  cron_expr: '',
  run_at: '',
  entry: 'patrol',
  input: '',
  host: '',
  overlap: 'skip',
  max_runs: 0,
  run_count: 0,
  status: 'active',
  next_run_at: '',
  last_run_at: '',
  last_session_id: '',
  created_by: '',
  created_at: '2026-11-20T00:00:00Z',
  updated_at: '',
  expert_slug: '',
  policy_mode: '',
  cluster: '',
  team_id: '',
  last_error: '',
  failure_threshold: 3,
  auto_pause_on_failure: false,
  consecutive_failures: 0,
  recent_runs: [],
  ...p,
});

const run = (p: Partial<AutomationRunView>): AutomationRunView => ({
  id: 1,
  automation_id: 'a',
  fire_ts: '',
  manual: false,
  status: 'created',
  session_id: '',
  error: '',
  created_at: '2026-11-25T00:00:00Z',
  outcome: '',
  ...p,
});

describe('filterAutomations', () => {
  it('搜索标题与指令', () => {
    const list = [
      auto({ id: '1', title: '磁盘巡检', input: '查盘' }),
      auto({ id: '2', title: '证书', input: '到期' }),
    ];
    expect(filterAutomations(list, '磁盘').map((x) => x.id)).toEqual(['1']);
    expect(filterAutomations(list, '到期').map((x) => x.id)).toEqual(['2']);
    expect(filterAutomations(list, '  ')).toHaveLength(2);
  });
});

describe('sortAutomations', () => {
  it('默认排序：下次运行升序，空值排后', () => {
    const list = [
      auto({ id: 'none', next_run_at: '' }),
      auto({ id: 'late', next_run_at: '2026-11-26T10:00:00Z' }),
      auto({ id: 'soon', next_run_at: '2026-11-25T10:00:00Z' }),
    ];
    expect(sortAutomations(list, 'next').map((x) => x.id)).toEqual(['soon', 'late', 'none']);
  });

  it('最近运行/创建时间倒序', () => {
    const list = [
      auto({ id: 'old', last_run_at: '2026-11-20T00:00:00Z' }),
      auto({ id: 'new', last_run_at: '2026-11-25T00:00:00Z' }),
    ];
    expect(sortAutomations(list, 'recent').map((x) => x.id)).toEqual(['new', 'old']);
    expect(sortAutomations(list, 'created')[0].id).toBe('old');
  });
});

describe('healthDots', () => {
  it('旧→新映射六态', () => {
    const runs = [
      run({ status: 'created', outcome: 'failed' }),
      run({ status: 'created', outcome: 'succeeded' }),
      run({ status: 'skipped_overlap', outcome: '' }),
      run({ status: 'failed_enqueue', outcome: '' }),
      run({ status: 'run_pending', outcome: '' }),
    ];
    expect(healthDots(auto({ recent_runs: runs }))).toEqual([
      'pending',
      'enqueue',
      'skipped',
      'ok',
      'failed',
    ]);
  });

  it('needs_review 与空历史', () => {
    expect(healthDots(auto({ recent_runs: [run({ outcome: 'needs_review' })] }))).toEqual(['review']);
    expect(healthDots(auto({}))).toEqual([]);
  });
});

describe('isLateRun', () => {
  it('超过 5 分钟才算补跑；手动拍不算', () => {
    expect(isLateRun(run({ fire_ts: '2026-11-25T09:00:00Z', created_at: '2026-11-25T09:20:00Z' }))).toBe(true);
    expect(isLateRun(run({ fire_ts: '2026-11-25T09:00:00Z', created_at: '2026-11-25T09:01:00Z' }))).toBe(false);
    expect(isLateRun(run({ fire_ts: '', created_at: '2026-11-25T09:01:00Z' }))).toBe(false);
  });
});

describe('runBulk', () => {
  it('串行执行且不中断，返回汇总', async () => {
    const fn = vi.fn(async (id: string) => {
      if (id === 'bad') throw new Error('x');
    });
    await expect(runBulk(['a', 'bad', 'c'], fn)).resolves.toEqual({ ok: 2, failed: 1 });
    expect(fn).toHaveBeenCalledTimes(3);
  });
});