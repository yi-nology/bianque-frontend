// App 级双出口 ErrorBoundary（批A5）：抛错后「重试」「回总览」双出口可见——
// 点「重试」清错原地重渲（自愈出口）；点「回总览」清错并落 #/overview（逃生出口）。
// 查询注意：antd Button 对两字中文标签自动插空格（accessible name=「重 试」），
// 用 /\^重\s?试$/ 正则容忍。
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ErrorBoundary } from './ErrorBoundary';

// 可控抛错子组件：首渲抛错，置 shouldThrow=false 后重渲正常（验证「清错重渲」）。
let shouldThrow = true;
function Thrower() {
  if (shouldThrow) throw new Error('boom-渲染爆炸');
  return <div>content-ok</div>;
}

// antd 两字中文按钮的 accessible name 带 auto-spacing（「重 试」）。
const retryBtn = () => screen.getByRole('button', { name: /^重\s?试$/ });
const overviewBtn = () => screen.getByRole('button', { name: '回总览' });

afterEach(() => {
  cleanup();
  shouldThrow = true;
  window.location.hash = '';
});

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
});
