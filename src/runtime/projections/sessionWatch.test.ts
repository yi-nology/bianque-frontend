// 多会话只读投影分片单测（M2b）：列表优先/详情兜底/状态未知/去重上限/终态不冒充。
import { describe, expect, it } from 'vitest';
import { buildSessionWatch, isTerminalSessionStatus, WATCH_MAX } from './sessionWatch';
import type { SessionSummaryView } from '../../types/api';

const summary = (over: Partial<SessionSummaryView> = {}): SessionSummaryView => ({
  session_id: 's1',
  case_id: 'c1',
  status: 'running',
  title: '磁盘检查',
  prompt_tokens: 0,
  completion_tokens: 0,
  llm_calls: 0,
  cost_usd: 0,
  host: 'h1',
  updated_at: '2026-12-02T10:00:00Z',
  cluster: '',
  target_pending: false,
  ...over,
});

const flags = (over: Partial<{ loading: Record<string, boolean>; errors: Record<string, boolean> }> = {}) => ({
  loading: {},
  errors: {},
  ...over,
});

describe('buildSessionWatch', () => {
  it('列表命中：用列表摘要（含 expert_slug/updated_at），运行态=非终态', () => {
    const w = buildSessionWatch(['s1'], [summary({ expert_slug: 'kylin' })], {}, flags());
    expect(w.s1).toMatchObject({
      status: 'running',
      title: '磁盘检查',
      expert_slug: 'kylin',
      updated_at: '2026-12-02T10:00:00Z',
      running: true,
      terminal: false,
      known: true,
    });
  });

  it('列表无行、详情在：详情兜底（terminal 判定生效，expert/updated_at 无源留空）', () => {
    const w = buildSessionWatch(
      ['old-1'],
      [],
      { 'old-1': { session_id: 'old-1', status: 'succeeded', title: '修复验证', case_id: 'c9', host: 'h9' } },
      flags(),
    );
    expect(w['old-1']).toMatchObject({
      status: 'succeeded',
      title: '修复验证',
      case_id: 'c9',
      host: 'h9',
      expert_slug: '',
      updated_at: '',
      running: false,
      terminal: true,
      known: true,
    });
  });

  it('列表与详情同在：列表优先（更新频率更高且带专家位）', () => {
    const w = buildSessionWatch(
      ['s1'],
      [summary({ title: '列表标题', expert_slug: 'kylin' })],
      { s1: { session_id: 's1', status: 'failed', title: '详情标题', case_id: 'c1', host: 'h1' } },
      flags(),
    );
    expect(w.s1.title).toBe('列表标题');
    expect(w.s1.expert_slug).toBe('kylin');
    expect(w.s1.status).toBe('running');
  });

  it('两路都无：状态未知（known=false），失败旗标显形；列表补到行后失败面消位', () => {
    const err = flags({ errors: { x: true } });
    const unknown = buildSessionWatch(['x'], [], {}, err);
    expect(unknown.x).toMatchObject({ status: '', known: false, error: true, running: false, terminal: false });
    const recovered = buildSessionWatch(['x'], [summary({ session_id: 'x' })], {}, err);
    expect(recovered.x).toMatchObject({ known: true, error: false, running: true });
  });

  it('加载旗标透出（详情未到不误报未知为错误）', () => {
    const w = buildSessionWatch(['x'], [], {}, flags({ loading: { x: true } }));
    expect(w.x.loading).toBe(true);
    expect(w.x.error).toBe(false);
  });

  it('去重保序 + 上限截断（WATCH_MAX）', () => {
    const ids = ['a', 'a', 'b'];
    expect(Object.keys(buildSessionWatch(ids, [], {}, flags()))).toEqual(['a', 'b']);
    const many = Array.from({ length: WATCH_MAX + 5 }, (_, i) => `s${i}`);
    expect(Object.keys(buildSessionWatch(many, [], {}, flags()))).toHaveLength(WATCH_MAX);
  });

  it('空 id 跳过；created/waiting_approval 都算运行中，timed_out 算终态', () => {
    const w = buildSessionWatch(
      ['', 'a', 'b', 'c'],
      [
        summary({ session_id: 'a', status: 'created' }),
        summary({ session_id: 'b', status: 'waiting_approval' }),
        summary({ session_id: 'c', status: 'timed_out' }),
      ],
      {},
      flags(),
    );
    expect(Object.keys(w)).toEqual(['a', 'b', 'c']);
    expect(w.a.running).toBe(true);
    expect(w.b.running).toBe(true);
    expect(w.c.terminal).toBe(true);
    expect(w.c.running).toBe(false);
  });
});

describe('isTerminalSessionStatus', () => {
  it('词表：succeeded/failed/cancelled/timed_out 终态，其余非终态', () => {
    for (const s of ['succeeded', 'failed', 'cancelled', 'timed_out']) expect(isTerminalSessionStatus(s)).toBe(true);
    for (const s of ['created', 'running', 'waiting_approval', '']) expect(isTerminalSessionStatus(s)).toBe(false);
  });
});