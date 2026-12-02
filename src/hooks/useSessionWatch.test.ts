// useSessionWatch 单测（M2b 多会话只读投影取数侧）：列表命中免详情请求/列表外补拉/
// 失败降级/空集合零请求。API 全 mock，不真打后端。
// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';

vi.mock('../api/sessions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/sessions')>();
  return { ...actual, getSession: vi.fn() };
});

import { getSession } from '../api/sessions';
import { useSessionStore } from '../store/sessionStore';
import { useSessionWatch } from './useSessionWatch';
import type { SessionSummaryView } from '../types/api';

const mockGetSession = vi.mocked(getSession);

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

const detail = (over: Record<string, unknown> = {}) => ({
  session: {
    session_id: 'old-1',
    status: 'succeeded',
    title: '修复验证',
    case_id: 'c9',
    host: 'h9',
    ...over,
  },
  steps: [],
});

afterEach(() => cleanup());

beforeEach(() => {
  vi.clearAllMocks();
  useSessionStore.setState({ sessions: [] });
});

describe('useSessionWatch', () => {
  it('列表命中走摘要免详情；列表外按 ID 补拉详情', async () => {
    useSessionStore.setState({ sessions: [summary({ session_id: 'sess-a', status: 'running', expert_slug: 'kylin' })] });
    mockGetSession.mockResolvedValue(detail() as never);
    const { result } = renderHook(() => useSessionWatch(['sess-a', 'old-1']));
    await waitFor(() => expect(result.current['old-1']?.status).toBe('succeeded'));
    expect(result.current['sess-a']).toMatchObject({ status: 'running', running: true, known: true, expert_slug: 'kylin' });
    expect(result.current['old-1']).toMatchObject({ title: '修复验证', terminal: true, known: true });
    expect(mockGetSession).toHaveBeenCalledTimes(1);
    expect(mockGetSession).toHaveBeenCalledWith('old-1');
  });

  it('详情失败且列表无行：状态未知（error=true），不冒充终态', async () => {
    mockGetSession.mockRejectedValueOnce(new Error('502'));
    const { result } = renderHook(() => useSessionWatch(['gone']));
    await waitFor(() => expect(result.current.gone?.error).toBe(true));
    expect(result.current.gone).toMatchObject({ status: '', known: false, running: false, terminal: false });
  });

  it('空集合：零请求零视图', () => {
    const { result } = renderHook(() => useSessionWatch([]));
    expect(result.current).toEqual({});
    expect(mockGetSession).not.toHaveBeenCalled();
  });

  it('列表后补到行：失败面消位并改用列表摘要', async () => {
    mockGetSession.mockRejectedValueOnce(new Error('502'));
    const { result, rerender } = renderHook(() => useSessionWatch(['sess-c']));
    await waitFor(() => expect(result.current['sess-c']?.error).toBe(true));
    useSessionStore.setState({ sessions: [summary({ session_id: 'sess-c', status: 'waiting_approval' })] });
    rerender();
    expect(result.current['sess-c']).toMatchObject({ known: true, error: false, status: 'waiting_approval', running: true });
  });
});