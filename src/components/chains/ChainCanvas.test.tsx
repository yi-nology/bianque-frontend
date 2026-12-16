// 画布框选（Shift+拖拽多选）测试：整块落在框内才算选中；端点胶囊不算。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { ChainCanvas, nodeAtPoint } from './ChainCanvas';
import type { DagNodeVM } from '../../utils/chainGraph';
import type { ChainSpecVM } from '../../utils/chainGraph';

afterEach(cleanup);

// 单节点图：横向布局（LoopForge 对位），节点坐标从 DOM 读，避免钉死布局常量。
const spec: ChainSpecVM = {
  slug: 'workflow/custom/x',
  name: 'x',
  description: '',
  version: 3,
  nodes: [{ id: 'n1', type: 'agent', agent: 'specialists/io', instruction: 'x' }],
  edges: [],
};

// 画布初始变换 x=40,y=24,k=1。
const graphToScreen = (x: number, y: number): { x: number; y: number } => ({ x: x + 40, y: y + 24 });

function nodeBox(container: HTMLElement): { x: number; y: number; w: number; h: number } {
  const el = container.querySelector('.dag-node') as HTMLElement;
  return {
    x: parseFloat(el.style.left),
    y: parseFloat(el.style.top),
    w: parseFloat(el.style.width),
    h: parseFloat(el.style.height),
  };
}

function boxSelect(from: { x: number; y: number }, to: { x: number; y: number }): string[] {
  const onBoxSelect = vi.fn();
  const { container } = render(<ChainCanvas spec={spec} onBoxSelect={onBoxSelect} />);
  const canvas = container.querySelector('.dag-canvas') as HTMLElement;
  fireEvent.mouseDown(canvas, { clientX: from.x, clientY: from.y, shiftKey: true });
  fireEvent.mouseUp(window, { clientX: to.x, clientY: to.y, shiftKey: true });
  return onBoxSelect.mock.calls[0]?.[0] ?? [];
}

describe('画布框选（Shift+拖拽）', () => {
  it('整块落在框内的节点被选中', () => {
    const { container } = render(<ChainCanvas spec={spec} />);
    const b = nodeBox(container);
    const ids = boxSelect(graphToScreen(b.x - 20, b.y - 20), graphToScreen(b.x + b.w + 20, b.y + b.h + 20));
    expect(ids).toEqual(['n1']);
  });

  it('只盖住一半的节点不算选中（框选要整块在框内）', () => {
    const { container } = render(<ChainCanvas spec={spec} />);
    const b = nodeBox(container);
    const ids = boxSelect(graphToScreen(b.x - 20, b.y - 20), graphToScreen(b.x + b.w + 20, b.y + b.h / 2));
    expect(ids).toEqual([]);
  });

  it('端点胶囊（触发输入/链终）不参与框选', () => {
    const ids = boxSelect(graphToScreen(-2000, -2000), graphToScreen(2000, 2000));
    expect(ids).toEqual(['n1']);
  });
});

// 拖拽连线（批620）：节点底部手柄 mousedown 起拖，松手命中节点=目标、空白=null。
describe('拖拽连线（批620）', () => {
  it('nodeAtPoint：命中可编辑节点；端点胶囊不参与；空白 null', () => {
    const nodes = [
      { id: 'a', kind: 'agent', x: 0, y: 0, w: 100, h: 40 },
      { id: 's', kind: 'start', x: 0, y: 0, w: 10, h: 10 },
      { id: 'e', kind: 'end', x: 0, y: 0, w: 10, h: 10 },
    ] as unknown as DagNodeVM[];
    expect(nodeAtPoint(nodes, { x: 50, y: 20 })).toBe('a');
    expect(nodeAtPoint(nodes, { x: 5, y: 5 })).toBe('a'); // 同区有 agent ⇒ 先命中 a，端点不参与
    expect(nodeAtPoint(nodes, { x: 500, y: 500 })).toBeNull();
  });

  it('手柄起拖 → 松手在节点上回调目标 id；松手空白回调 null', () => {
    const onStart = vi.fn();
    const onEnd = vi.fn();
    const { container } = render(
      <ChainCanvas spec={spec} connectable onConnectDragStart={onStart} onConnectDragEnd={onEnd} />,
    );
    const port = container.querySelector('[aria-label="从 n1 拖拽连线"]') as HTMLElement;
    expect(port).toBeTruthy();
    fireEvent.mouseDown(port);
    expect(onStart).toHaveBeenCalledWith('n1', 'out');
    // 节点中心（从 DOM 读图坐标 + 初始变换 40/24）
    const b = nodeBox(container);
    const cx = b.x + b.w / 2 + 40;
    const cy = b.y + b.h / 2 + 24;
    fireEvent.mouseMove(window, { clientX: cx, clientY: cy });
    fireEvent.mouseUp(window, { clientX: cx, clientY: cy });
    expect(onEnd).toHaveBeenLastCalledWith('n1');
    // 空白处松手
    fireEvent.mouseDown(port);
    fireEvent.mouseUp(window, { clientX: 4000, clientY: 4000 });
    expect(onEnd).toHaveBeenLastCalledWith(null);
  });

  it('非编辑态不渲染手柄', () => {
    const { container } = render(<ChainCanvas spec={spec} />);
    expect(container.querySelector('[aria-label="从 n1 拖拽连线"]')).toBeNull();
  });
});

// 节点拖拽（LoopForge 对位）：指针位移转图坐标回调 onNodeMove；连线手柄不触发节点拖拽。
describe('节点拖拽改手工位置', () => {
  it('拖动节点回调新位置（屏幕位移 ÷ zoom）', () => {
    const onMove = vi.fn();
    const { container } = render(<ChainCanvas spec={spec} onNodeMove={onMove} />);
    const node = container.querySelector('.dag-node') as HTMLElement;
    const b = nodeBox(container);
    fireEvent.pointerDown(node, { clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerMove(window, { clientX: 140, clientY: 130 });
    fireEvent.pointerUp(window, { clientX: 140, clientY: 130 });
    expect(onMove).toHaveBeenCalled();
    const last = onMove.mock.calls.at(-1);
    expect(last?.[0]).toBe('n1');
    expect(last?.[1].x).toBeCloseTo(b.x + 40, 0);
    expect(last?.[1].y).toBeCloseTo(b.y + 30, 0);
  });

  it('位移小于 3px 不触发拖拽，仅保持点击选中语义', () => {
    const onMove = vi.fn();
    const onSelect = vi.fn();
    const { container } = render(<ChainCanvas spec={spec} onNodeMove={onMove} onSelect={onSelect} />);
    const node = container.querySelector('.dag-node') as HTMLElement;
    fireEvent.pointerDown(node, { clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerUp(window, { clientX: 101, clientY: 101 });
    expect(onMove).not.toHaveBeenCalled();
    fireEvent.click(node);
    expect(onSelect).toHaveBeenCalledWith('n1');
  });

  it('连线手柄上的拖拽不移动节点', () => {
    const onMove = vi.fn();
    const { container } = render(
      <ChainCanvas spec={spec} connectable onNodeMove={onMove} onConnectDragStart={() => {}} />,
    );
    const port = container.querySelector('[aria-label="从 n1 拖拽连线"]') as HTMLElement;
    fireEvent.pointerDown(port, { clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerMove(window, { clientX: 150, clientY: 150 });
    fireEvent.pointerUp(window, { clientX: 150, clientY: 150 });
    expect(onMove).not.toHaveBeenCalled();
  });

  it('showMinimap 渲染小地图，缺省不渲染', () => {
    const { container, rerender } = render(<ChainCanvas spec={spec} />);
    expect(container.querySelector('.dag-minimap')).toBeNull();
    rerender(<ChainCanvas spec={spec} showMinimap />);
    const mm = container.querySelector('.dag-minimap');
    expect(mm).toBeTruthy();
    expect(mm?.querySelectorAll('.dag-mm-node').length).toBe(3); // 触发输入 + n1 + 链终
  });

  it('节点右键回调传 id 与屏幕坐标并选中节点', () => {
    const onCtx = vi.fn();
    const onSelect = vi.fn();
    const { container } = render(<ChainCanvas spec={spec} onSelect={onSelect} onNodeContextMenu={onCtx} />);
    const node = container.querySelector('.dag-node') as HTMLElement;
    fireEvent.contextMenu(node, { clientX: 123, clientY: 45 });
    expect(onCtx).toHaveBeenCalledWith('n1', 123, 45);
    expect(onSelect).toHaveBeenCalledWith('n1');
  });
});
