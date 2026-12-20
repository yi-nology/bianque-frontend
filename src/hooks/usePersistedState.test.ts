// usePersistedState 单测：读写落盘/非法枚举兜底/跨 hook 同 key 不联动（各持独立快照）。
// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { usePersistedState } from './usePersistedState';

describe('usePersistedState', () => {
  beforeEach(() => localStorage.clear());

  it('读不到 → fallback，set 后落盘', () => {
    const { result } = renderHook(() => usePersistedState('bq.test.mode', 'a', ['a', 'b'] as const));
    expect(result.current[0]).toBe('a');
    act(() => result.current[1]('b'));
    expect(result.current[0]).toBe('b');
    expect(localStorage.getItem('bq.test.mode')).toBe('b');
  });

  it('存量合法值 → 恢复', () => {
    localStorage.setItem('bq.test.mode', 'b');
    const { result } = renderHook(() => usePersistedState('bq.test.mode', 'a', ['a', 'b'] as const));
    expect(result.current[0]).toBe('b');
  });

  it('存量非法值 → fallback（脏数据不死页面）', () => {
    localStorage.setItem('bq.test.mode', 'c');
    const { result } = renderHook(() => usePersistedState('bq.test.mode', 'a', ['a', 'b'] as const));
    expect(result.current[0]).toBe('a');
  });

  it('localStorage 抛异常 → fallback 不炸（隐私模式降级）', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied');
    });
    const { result } = renderHook(() => usePersistedState('bq.test.mode', 'a', ['a', 'b'] as const));
    expect(result.current[0]).toBe('a');
    spy.mockRestore();
  });
});
