// 图表库冒烟（M2b，G34 缺口补齐）：Bar/Line/Pie 自绘 SVG 三件的最小渲染契约——
// 有数据即出 svg、系列/类目标签可达、扇区数=条目数。拓扑/时间线/迷你线已有专测。
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { BarChart } from './BarChart';
import { LineChart } from './LineChart';
import { PieChart } from './PieChart';

afterEach(() => cleanup());

const series = [
  { label: '调用次数', points: [{ t: 'a', v: 1 }, { t: 'b', v: 3 }, { t: 'c', v: 2 }] },
];

describe('图表库 SVG 契约', () => {
  it('BarChart：柱形 svg + 系列图例 + 类目标签', () => {
    const { container } = render(<BarChart spec={{ kind: 'bar', title: '专家调用', series }} />);
    expect(container.querySelector('svg')).toBeTruthy();
    expect(container.textContent).toContain('调用次数');
    expect(container.textContent).toContain('a');
  });

  it('LineChart：折线 svg + 系列图例', () => {
    const { container } = render(<LineChart spec={{ kind: 'line', title: '趋势', unit: '个', series }} />);
    expect(container.querySelector('svg')).toBeTruthy();
    expect(container.textContent).toContain('调用次数');
  });

  it('PieChart：扇区数=条目数，百分比文案可见', () => {
    const { container } = render(
      <PieChart spec={{ kind: 'pie', title: '占比', items: [{ label: '专家A', value: 3 }, { label: '专家B', value: 1 }] }} />,
    );
    expect(container.querySelector('svg')).toBeTruthy();
    // 两个扇区 path（含 2π 退化保护也仍是两段）
    expect(container.querySelectorAll('path').length).toBeGreaterThanOrEqual(2);
    expect(container.textContent).toContain('专家A');
    expect(container.textContent).toContain('75%');
  });
});