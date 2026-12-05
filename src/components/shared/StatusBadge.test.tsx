// 统一状态徽标（2026-12 对标 LoopForge .hui-badge）：色调/文案/呼吸灯单源。
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { StatusBadge } from './StatusBadge';

afterEach(() => cleanup());

describe('StatusBadge', () => {
  it('running 走 info 色调并渲染呼吸灯（不是静态圆点）', () => {
    const { container } = render(<StatusBadge status="running" />);
    const el = container.querySelector('.bq-state') as HTMLElement;
    expect(el.classList.contains('bq-state--info')).toBe(true);
    expect(el.textContent).toContain('运行中');
    expect(container.querySelector('.bq-lamp')).toBeTruthy();
    expect(container.querySelector('.bq-state-dot')).toBeFalsy();
  });

  it('终态按语义分色且无呼吸灯', () => {
    const ok = render(<StatusBadge status="succeeded" />);
    expect(ok.container.querySelector('.bq-state--success')).toBeTruthy();
    expect(ok.container.querySelector('.bq-lamp')).toBeFalsy();
    cleanup();
    const bad = render(<StatusBadge status="failed" />);
    expect(bad.container.querySelector('.bq-state--danger')).toBeTruthy();
    expect(bad.container.textContent).toContain('失败');
  });

  it('节点状态用节点词表（approved → 已批准 / success）', () => {
    const { container } = render(<StatusBadge kind="node" status="approved" />);
    expect(container.textContent).toContain('已批准');
    expect(container.querySelector('.bq-state--success')).toBeTruthy();
  });

  it('未知状态原样透出（协议新增档位不显示空白）', () => {
    const { container } = render(<StatusBadge status="mystery" />);
    expect(container.textContent).toContain('mystery');
  });
});
