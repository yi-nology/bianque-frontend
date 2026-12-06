// 会话产物 hook 测试（LoopForge 未读/自动展开数据面）：历史产物不误报未读、
// 未读按最新版本时间折算、artifact_registered 首个信号只做基线、后续触发 arrival+回刷。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { listSessionArtifacts } from '../api/artifacts';
import { useSessionArtifacts } from './useSessionArtifacts';
import { useSessionStore } from '../store/sessionStore';

vi.mock('../api/artifacts', () => ({
  listSessionArtifacts: vi.fn(),
}));

const item = (id: string, at: string) => ({
  artifact_id: id,
  kind: 'report',
  title: id,
  latest_seq: 1,
  created_by: 'demo',
  created_at: at,
  versions: [{ seq: 1, mime_type: 'text/markdown', size: 10, reason: '', created_at: at }],
});

const ev = (id: number) => ({ id, type: 'artifact_registered', level: 'info', session_id: 's1' });

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  useSessionStore.setState({ events: [] });
  vi.mocked(listSessionArtifacts).mockResolvedValue({ items: [] } as never);
});

afterEach(() => cleanup());

describe('useSessionArtifacts', () => {
  it('未读=最新版本时间晚于已读基线的产物数', async () => {
    localStorage.setItem('bianque:session:artifacts-seen:s1', '2026-12-01T00:00:00Z');
    vi.mocked(listSessionArtifacts).mockResolvedValue({
      items: [item('a', '2026-12-02T00:00:00Z'), item('b', '2026-11-30T00:00:00Z')],
    } as never);
    const { result } = renderHook(() => useSessionArtifacts('s1'));
    await waitFor(() => expect(result.current.items.length).toBe(2));
    expect(result.current.unread).toBe(1);
    act(() => result.current.markSeen());
    expect(result.current.unread).toBe(0);
    expect(localStorage.getItem('bianque:session:artifacts-seen:s1')).toBeTruthy();
  });

  it('首次进入某会话以「此刻」播种基线：历史产物不算未读', async () => {
    vi.mocked(listSessionArtifacts).mockResolvedValue({
      items: [item('a', '2026-01-01T00:00:00Z')],
    } as never);
    const { result } = renderHook(() => useSessionArtifacts('s1'));
    await waitFor(() => expect(result.current.items.length).toBe(1));
    expect(result.current.unread).toBe(0);
    expect(localStorage.getItem('bianque:session:artifacts-seen:s1')).toBeTruthy();
  });

  it('服务端 +08:00 时间与 Z 基线按数值比较：不因字典序把旧产物误报未读', async () => {
    // 11:41+08:00 = 03:41Z < 04:00Z 基线 ⇒ 已读；12:30+08:00 = 04:30Z > 基线 ⇒ 未读。
    localStorage.setItem('bianque:session:artifacts-seen:s1', '2026-12-06T04:00:00Z');
    vi.mocked(listSessionArtifacts).mockResolvedValue({
      items: [item('old', '2026-12-06T11:41:49+08:00'), item('new', '2026-12-06T12:30:00+08:00')],
    } as never);
    const { result } = renderHook(() => useSessionArtifacts('s1'));
    await waitFor(() => expect(result.current.items.length).toBe(2));
    expect(result.current.unread).toBe(1);
  });

  it('artifact_registered：首个信号只记基线，后续信号 arrival+1 并回刷', async () => {
    const { result } = renderHook(() => useSessionArtifacts('s1'));
    await waitFor(() => expect(listSessionArtifacts).toHaveBeenCalled());
    vi.mocked(listSessionArtifacts).mockClear();
    // 第一个信号是打开会话时的历史回放：不触发自动展开。
    act(() => useSessionStore.setState({ events: [ev(10)] as never }));
    expect(result.current.arrival).toBe(0);
    // 第二个信号是活事件：arrival+1，并静默回刷产物列表。
    act(() => useSessionStore.setState({ events: [ev(10), ev(11)] as never }));
    await waitFor(() => expect(result.current.arrival).toBe(1));
    await waitFor(() => expect(listSessionArtifacts).toHaveBeenCalled());
  });

  it('会话切换重置 arrival 与列表', async () => {
    const { result, rerender } = renderHook(({ sid }) => useSessionArtifacts(sid), {
      initialProps: { sid: 's1' as string | null },
    });
    await waitFor(() => expect(listSessionArtifacts).toHaveBeenCalledWith('s1'));
    rerender({ sid: 's2' });
    await waitFor(() => expect(listSessionArtifacts).toHaveBeenCalledWith('s2'));
    expect(result.current.arrival).toBe(0);
    expect(result.current.items).toEqual([]);
  });
});