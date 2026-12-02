// App 级双出口 ErrorBoundary（批A5）：抛错后「重试」「回总览」双出口可见——
// 点「重试」清错原地重渲（自愈出口）；点「回总览」清错并落 #/overview（逃生出口）。
// 查询注意：antd Button 对两字中文标签自动插空格（accessible name=「重 试」），
// 用 /\^重\s?试$/ 正则容忍。
//
// 批 H1 fix：懒 chunk 加载失败识别与自动刷新守卫——app 级边界识别动态导入失败
// 文案自动 reload 一次（sessionStorage 旗标防循环），二次失败落错误面板+手动刷新
// 提示；timeline 级不自动 reload。
// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ErrorBoundary } from './ErrorBoundary';

// 可控抛错子组件：首渲抛错，置 shouldThrow=false 后重渲正常（验证「清错重渲」）。
// 批 H1 fix 追加 chunkError 通道：置成动态导入失败形态的 Error 即抛该错误。
let shouldThrow = true;
let chunkError: Error | null = null;
function Thrower() {
  if (chunkError) throw chunkError;
  if (shouldThrow) throw new Error('boom-渲染爆炸');
  return <div>content-ok</div>;
}

// antd 两字中文按钮的 accessible name 带 auto-spacing（「重 试」）。
const retryBtn = () => screen.getByRole('button', { name: /^重\s?试$/ });
const overviewBtn = () => screen.getByRole('button', { name: '回总览' });

// ⚠️ jsdom 的 window.location 是 LegacyUnforgeable（单方法不可 spy）⇒ 整体替换，
// 仅 reload 换成 mock、其余属性透传（hash 读写等既有断言不受影响）。
const reloadMock = vi.fn();
const realLocation = window.location;

beforeAll(() => {
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...realLocation, reload: reloadMock },
  });
});

afterAll(() => {
  Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
});

afterEach(() => {
  cleanup();
  shouldThrow = true;
  chunkError = null;
  sessionStorage.removeItem('chunk-reload-flag');
  reloadMock.mockReset();
  window.location.hash = '';
});

// 三家浏览器的动态导入失败文案（覆盖 CHUNK_FAILURE_RE 三分支与大小写差异）。
const chromeChunkError = new Error(
  'Failed to fetch dynamically imported module: http://localhost/assets/ApprovalsView-abc.js',
);
const safariChunkError = new Error('Importing a module failed: http://localhost/assets/SkillsView.js');
const firefoxChunkError = new Error('error loading dynamically imported module');

describe('ErrorBoundary', () => {
  it('子组件抛错后降级出「重试」「回总览」双出口按钮', () => {
    render(
      <ErrorBoundary scope="app">
        <Thrower />
      </ErrorBoundary>,
    );
    expect(retryBtn()).toBeTruthy();
    expect(overviewBtn()).toBeTruthy();
    expect(screen.getByText(/boom-渲染爆炸/)).toBeTruthy();
  });

  it('点「重试」清错并原地重渲子组件', () => {
    render(
      <ErrorBoundary scope="app">
        <Thrower />
      </ErrorBoundary>,
    );
    shouldThrow = false; // 故障排除后自愈：重试不再复抛
    fireEvent.click(retryBtn());
    expect(screen.getByText('content-ok')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^重\s?试$/ })).toBeNull();
  });

  it('点「回总览」清错并将 hash 置 #/overview', () => {
    render(
      <ErrorBoundary scope="app">
        <Thrower />
      </ErrorBoundary>,
    );
    shouldThrow = false;
    fireEvent.click(overviewBtn());
    expect(window.location.hash).toBe('#/overview');
    expect(screen.getByText('content-ok')).toBeTruthy();
  });

  it('timeline scope（缺省）同样提供双出口——单卡降级不丢兜底语义', () => {
    render(
      <ErrorBoundary>
        <Thrower />
      </ErrorBoundary>,
    );
    expect(retryBtn()).toBeTruthy();
    expect(overviewBtn()).toBeTruthy();
  });

  // ── 批 H1 fix：懒 chunk 加载失败识别与自动刷新守卫 ──

  it('app 级边界接住懒 chunk 失败（Chrome 文案）⇒ 自动 reload 一次并落防循环旗标', () => {
    // 「旗标先于 reload」显式断言：mock 内读 sessionStorage，reload 被调用那一刻
    // 旗标必须已在（跨刷新幸存才有防循环语义）。
    let flagAtReload: string | null = null;
    reloadMock.mockImplementation(() => {
      flagAtReload = sessionStorage.getItem('chunk-reload-flag');
    });
    shouldThrow = false;
    chunkError = chromeChunkError;
    render(
      <ErrorBoundary scope="app">
        <Thrower />
      </ErrorBoundary>,
    );
    expect(reloadMock).toHaveBeenCalledTimes(1);
    expect(flagAtReload).toBe('1');
    expect(sessionStorage.getItem('chunk-reload-flag')).toBe('1');
  });

  it('旗标写失败（隐私模式模拟）⇒ 不自动 reload，落既有错误面板（安全侧降级）', () => {
    // setItem 抛错 ⇒ 旗标落不了盘 ⇒ 若照常 reload 即成死循环（fix2 修的正是这个）。
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('setItem 抛错（隐私模式模拟）', 'QuotaExceededError');
    });
    try {
      shouldThrow = false;
      chunkError = safariChunkError;
      render(
        <ErrorBoundary scope="app">
          <Thrower />
        </ErrorBoundary>,
      );
      expect(reloadMock).not.toHaveBeenCalled();
      // 既有双出口面板兜底（旗标未落盘 ⇒ 无「刷新」提示语，双出口仍在）。
      expect(retryBtn()).toBeTruthy();
      expect(overviewBtn()).toBeTruthy();
    } finally {
      setSpy.mockRestore();
    }
  });

  it('二次失败不再 reload：落既有错误面板并提示「网络恢复后请刷新页面」', () => {
    sessionStorage.setItem('chunk-reload-flag', '1'); // reload 已用过（模拟刷新后仍失败）
    shouldThrow = false;
    chunkError = safariChunkError; // 换 Safari/新版文案，顺带覆盖 /i 与第二分支
    render(
      <ErrorBoundary scope="app">
        <Thrower />
      </ErrorBoundary>,
    );
    expect(reloadMock).not.toHaveBeenCalled();
    expect(screen.getByText(/网络恢复后请刷新页面/)).toBeTruthy();
    // 既有双出口保留（非 chunk 成分重试仍可能有用），不吞不猜。
    expect(retryBtn()).toBeTruthy();
    expect(overviewBtn()).toBeTruthy();
  });

  it('非 chunk 错误不触发自动 reload（双出口语义不变）', () => {
    render(
      <ErrorBoundary scope="app">
        <Thrower />
      </ErrorBoundary>,
    );
    expect(reloadMock).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('chunk-reload-flag')).toBeNull();
  });

  it('timeline 级边界对 chunk 失败不自动 reload（单卡级留给双出口）', () => {
    shouldThrow = false;
    chunkError = firefoxChunkError;
    render(
      <ErrorBoundary>
        <Thrower />
      </ErrorBoundary>,
    );
    expect(reloadMock).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('chunk-reload-flag')).toBeNull();
    expect(retryBtn()).toBeTruthy();
  });
});
