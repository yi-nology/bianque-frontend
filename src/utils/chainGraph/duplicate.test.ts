// 复制节点（LoopForge ⌘D 对位）：新 id 避撞、不复制连线、有位置时偏移。
import { describe, expect, it } from 'vitest';
import { duplicateGraphNode } from './graphOps';
import type { GraphEdgeVM, GraphNodeVM } from './types';

const nodes = (): GraphNodeVM[] => [
  { id: 'n1', type: 'agent', agent: 'platform/generalist', instruction: 'x', title: '分析', position: { x: 100, y: 200 } },
  { id: 'n2', type: 'notify', message: 'done' },
];
const edges = (): GraphEdgeVM[] => [{ from: 'n1', to: 'n2' }];

describe('duplicateGraphNode', () => {
  it('克隆配置、生成 n1-copy、不复制连线、位置偏移 40', () => {
    const ns = nodes();
    const es = edges();
    const res = duplicateGraphNode(ns, es, 'n1');
    expect(res).toEqual({ ok: true, newId: 'n1-copy' });
    expect(es).toHaveLength(1);
    const copy = ns.find((n) => n.id === 'n1-copy');
    expect(copy?.title).toBe('分析 副本');
    expect(copy?.position).toEqual({ x: 140, y: 240 });
    expect(copy?.instruction).toBe('x');
  });

  it('重复复制自动避让 id', () => {
    const ns = nodes();
    expect(duplicateGraphNode(ns, [], 'n1').newId).toBe('n1-copy');
    expect(duplicateGraphNode(ns, [], 'n1').newId).toBe('n1-copy2');
  });

  it('源节点不存在返回失败且不改数据', () => {
    const ns = nodes();
    const res = duplicateGraphNode(ns, [], 'nope');
    expect(res.ok).toBe(false);
    expect(ns).toHaveLength(2);
  });
});
