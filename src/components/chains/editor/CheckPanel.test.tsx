// 配置检查面板：问题清单可定位、空态通过、服务端结论两态。
//
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChainCheckPanel } from './CheckPanel';

afterEach(cleanup);

describe('ChainCheckPanel', () => {
  it('列出阻断问题并可点击定位', () => {
    const onLocate = vi.fn();
    render(<ChainCheckPanel problems={['nodes[0](n1): agent 节点缺 agent', 'edges[0]: 边源节点不存在']} onLocate={onLocate} />);
    expect(screen.getByText('配置检查')).toBeTruthy();
    fireEvent.click(screen.getByText(/agent 节点缺 agent/));
    expect(onLocate).toHaveBeenCalledWith('nodes[0](n1): agent 节点缺 agent');
  });

  it('零问题显示通过态', () => {
    render(<ChainCheckPanel problems={[]} onLocate={() => {}} />);
    expect(screen.getByText('结构校验通过')).toBeTruthy();
    expect(screen.getByText(/未发现问题/)).toBeTruthy();
  });

  it('提供返回画布出口', () => {
    const onBack = vi.fn();
    render(<ChainCheckPanel problems={[]} onLocate={() => {}} onBack={onBack} />);
    fireEvent.click(screen.getByRole('button', { name: '返回画布' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('服务端校验通过展示 outline，失败逐条可定位', () => {
    const onLocate = vi.fn();
    const { rerender } = render(
      <ChainCheckPanel
        problems={[]}
        serverCheck={{ ok: true, issues: [], outline: 'n1 → n2' }}
        onLocate={onLocate}
      />,
    );
    expect(screen.getByText('n1 → n2')).toBeTruthy();
    rerender(
      <ChainCheckPanel
        problems={[]}
        serverCheck={{ ok: false, issues: ['专家不存在: foo'], outline: '' }}
        onLocate={onLocate}
      />,
    );
    expect(screen.getByText('服务端校验未通过/有提示')).toBeTruthy();
    fireEvent.click(screen.getByText('专家不存在: foo'));
    expect(onLocate).toHaveBeenCalledWith('专家不存在: foo');
  });
});
