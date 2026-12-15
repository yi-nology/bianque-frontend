// 边条件面板：三态互斥（无条件/条件/兜底）与 when 字段编辑。
//
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { EdgeConditionPanel, edgeMode } from './EdgeConditionPanel';

beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  })) as unknown as typeof window.matchMedia;
});

afterEach(cleanup);

const source = { id: 'n1', type: 'agent' };

describe('EdgeConditionPanel', () => {
  it('edgeMode 三态判定', () => {
    expect(edgeMode({ from: 'n1', to: 'n2' })).toBe('none');
    expect(edgeMode({ from: 'n1', to: 'n2', when: { field: 'n1.output.x', op: 'eq', value: 1 } })).toBe('when');
    expect(edgeMode({ from: 'n1', to: 'n2', default: true })).toBe('default');
  });

  it('切到条件产出空 when；切到兜底产出 default；切回无条件清空', () => {
    const onChange = vi.fn();
    const { rerender } = render(<EdgeConditionPanel edge={{ from: 'n1', to: 'n2' }} source={source} onChange={onChange} />);
    fireEvent.click(screen.getByText('条件'));
    expect(onChange).toHaveBeenLastCalledWith({ when: { field: '', op: 'eq', value: '' } });
    rerender(
      <EdgeConditionPanel
        edge={{ from: 'n1', to: 'n2', when: { field: '', op: 'eq', value: '' } }}
        source={source}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByText('兜底'));
    expect(onChange).toHaveBeenLastCalledWith({ default: true });
    rerender(<EdgeConditionPanel edge={{ from: 'n1', to: 'n2', default: true }} source={source} onChange={onChange} />);
    expect(screen.getByText(/同端口所有条件边都未命中/)).toBeTruthy();
    fireEvent.click(screen.getByText('无条件'));
    expect(onChange).toHaveBeenLastCalledWith({});
  });

  it('条件态编辑判定域与值', () => {
    const onChange = vi.fn();
    render(
      <EdgeConditionPanel
        edge={{ from: 'n1', to: 'n2', when: { field: 'n1.output.confidence', op: 'eq', value: 'low' } }}
        source={source}
        onChange={onChange}
      />,
    );
    // 第一个 combobox = 判定域 AutoComplete（第二个是运算符 Select）。
    const field = screen.getAllByRole('combobox')[0];
    fireEvent.change(field, { target: { value: 'n1.output.level' } });
    expect(onChange).toHaveBeenLastCalledWith({
      when: { field: 'n1.output.level', op: 'eq', value: 'low' },
    });
    const value = screen.getByPlaceholderText('比较值');
    fireEvent.change(value, { target: { value: 'high' } });
    expect(onChange).toHaveBeenLastCalledWith({
      when: { field: 'n1.output.confidence', op: 'eq', value: 'high' },
    });
  });
});
