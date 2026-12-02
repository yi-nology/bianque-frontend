// PaneSuspense 契约测试（批 H1 路由级分包）：VIEW_PANES 的懒视图在 chunk 抵达前
// 出骨架态（.page 卡形）、抵达后换视图本体；静态子件直穿不闪骨架（OverviewView
// 留静态的口径靠这条守住）。
//
// ⚠️ 等待窗口不靠时序猜：用「手工卡住的 loader + 手动 resolve」精确控制
//   React.lazy 的挂起/恢复边沿（jsdom 下动态 import 是真异步）。
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { lazy } from 'react';
import type { ComponentType } from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { PaneSkeleton, PaneSuspense } from './PaneSuspense';

type ViewModule = { default: ComponentType };

afterEach(() => cleanup());

describe('PaneSuspense（批 H1）', () => {
  it('chunk 抵达前：渲染 .page 骨架态（role=status），不渲染视图本体', () => {
    // 永不 resolve 的 lazy：把「等待窗口」钉死成可断言的静态形态。
    const Never = lazy(() => new Promise<ViewModule>(() => {}));
    const { container, getByRole, queryByText } = render(
      <PaneSuspense>
        <Never />
        <div>视图本体</div>
      </PaneSuspense>,
    );
    expect(getByRole('status')).toBeTruthy();
    // 骨架占位复用 .page 卡形（与各视图根容器同几何，防布局跳变）。
    expect(container.querySelector('.page')).toBeTruthy();
    expect(container.querySelector('.ant-skeleton')).toBeTruthy();
    expect(queryByText('视图本体')).toBeNull();
  });

  it('chunk 抵达后：骨架退场，视图本体渲染', async () => {
    let resolve!: (m: ViewModule) => void;
    const Late = lazy(() => new Promise<ViewModule>((r) => (resolve = r)));
    const { getByText, queryByRole } = render(
      <PaneSuspense>
        <Late />
      </PaneSuspense>,
    );
    expect(queryByRole('status')).toBeTruthy();
    resolve({ default: () => <div>视图本体</div> });
    await waitFor(() => expect(getByText('视图本体')).toBeTruthy());
    expect(queryByRole('status')).toBeNull();
  });

  it('静态子件（非 lazy，如 OverviewView）：直接渲染，无骨架闪烁', () => {
    const { getByText, queryByRole } = render(
      <PaneSuspense>
        <div>静态件</div>
      </PaneSuspense>,
    );
    expect(getByText('静态件')).toBeTruthy();
    expect(queryByRole('status')).toBeNull();
  });

  it('PaneSkeleton：独立可用的 .page 卡形骨架（role=status）', () => {
    const { container, getByRole } = render(<PaneSkeleton />);
    expect(getByRole('status')).toBeTruthy();
    expect(container.querySelector('.page')).toBeTruthy();
  });
});
