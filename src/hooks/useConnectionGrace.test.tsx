// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useConnectionGrace } from './useConnectionGrace';
import { useSessionStore } from '../store/sessionStore';

// 断连胶囊判据三态（2026-12-04 修）：连接正常必须不显示（此前 hook 返回语义与
// 消费面一正一反，SessionHeader 侧连接正常时反而渲染胶囊）；断开走宽限；真实
// 退避重试立即显示。
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useSessionStore.setState({ connected: true, reconnectCount: 0 });
});

describe('useConnectionGrace', () => {
  it('连接正常：不显示胶囊', () => {
    useSessionStore.setState({ connected: true, reconnectCount: 0 });
    const { result } = renderHook(() => useConnectionGrace());
    expect(result.current).toBe(false);
  });

  it('刚断开（宽限期内）不显示，超时后显示', async () => {
    vi.useFakeTimers();
    useSessionStore.setState({ connected: false, reconnectCount: 0 });
    const { result } = renderHook(() => useConnectionGrace());
    expect(result.current).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(result.current).toBe(true);
  });

  it('真实退避重试（reconnectCount>0）立即显示，不等宽限', () => {
    useSessionStore.setState({ connected: false, reconnectCount: 2 });
    const { result } = renderHook(() => useConnectionGrace());
    expect(result.current).toBe(true);
  });

  it('宽限期内重新连上：不显示且计时归零', async () => {
    vi.useFakeTimers();
    useSessionStore.setState({ connected: false, reconnectCount: 0 });
    const { result } = renderHook(() => useConnectionGrace());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(result.current).toBe(false);
    await act(async () => {
      useSessionStore.setState({ connected: true });
    });
    expect(result.current).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    expect(result.current).toBe(false);
  });
});
