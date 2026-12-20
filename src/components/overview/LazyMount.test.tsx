// LazyMount 单测：IO 缺席降级全量挂载 / IO 在场时入视口才挂载。
// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { LazyMount } from './LazyMount';

afterEach(cleanup);

describe('LazyMount', () => {
  it('IO 缺席 → 直接挂载（降级=全量挂载不是白屏）', () => {
    render(
      <LazyMount minHeight={200}>
        <div>heavy-card</div>
      </LazyMount>,
    );
    expect(screen.getByText('heavy-card')).toBeTruthy();
  });

  it('IO 在场 + 未入视口 → 占位；入视口 → 挂载', () => {
    const cbs: IntersectionObserverCallback[] = [];
    class FakeIO {
      observe(_el: Element) {}
      disconnect() {}
      unobserve() {}
      constructor(cb: IntersectionObserverCallback) { cbs.push(cb); }
    }
    vi.stubGlobal('IntersectionObserver', FakeIO as unknown as typeof IntersectionObserver);
    render(
      <LazyMount minHeight={200}>
        <div>lazy-card</div>
      </LazyMount>,
    );
    expect(screen.queryByText('lazy-card')).toBeNull();
    act(() => { for (const cb of cbs) cb([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver); });
    expect(screen.getByText('lazy-card')).toBeTruthy();
    vi.unstubAllGlobals();
  });
});
