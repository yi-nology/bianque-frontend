// 子链节点（M4-C）前端镜像用例：节点类型登记/出厂值/保存前校验（含自环）。
// 跨链环/深度由后端保存期递归检（前端只有单图视野），不在本文件断言。
import { describe, expect, it } from 'vitest';
import {
  CHAIN_TYPE_META,
  GRAPH_NODE_TYPES,
  newGraphNode,
  validateGraphNode,
  validateGraphSpec,
} from './index';
import type { ChainSpecVM } from './index';

describe('子链节点类型登记', () => {
  it('类型全集与元数据包含 chain（画布/菜单/图标共用键域）', () => {
    expect(GRAPH_NODE_TYPES).toContain('chain');
    expect(CHAIN_TYPE_META.chain.label).toBe('子链');
  });

  it('出厂值带空 chain（插入即提示补 slug）', () => {
    const n = newGraphNode('chain', 'n1');
    expect(n.type).toBe('chain');
    expect(n.chain).toBe('');
  });
});

describe('子链节点保存前校验', () => {
  it('缺 chain / slug 非法 / 合法', () => {
    const missing = validateGraphNode({ id: 'n1', type: 'chain' }, 'nodes[0](n1)');
    expect(missing.join(';')).toContain('缺 chain');

    const bad = validateGraphNode({ id: 'n1', type: 'chain', chain: 'kylin-insight' }, 'nodes[0](n1)');
    expect(bad.join(';')).toContain('子链 slug');

    const ok = validateGraphNode({ id: 'n1', type: 'chain', chain: 'workflow/kylin-insight' }, 'nodes[0](n1)');
    expect(ok).toEqual([]);
  });

  it('自环：spec.slug 与节点 chain 相同 ⇒ 保存前报错', () => {
    const spec: ChainSpecVM = {
      slug: 'workflow/custom/demo',
      name: 'demo',
      description: '',
      version: 3,
      nodes: [{ id: 'n1', type: 'chain', chain: 'workflow/custom/demo' }],
      edges: [],
    };
    const probs = validateGraphSpec(spec);
    expect(probs.join(';')).toContain('子链不能引用自身');
  });

  it('合法嵌套引用不报链相关错误', () => {
    const spec: ChainSpecVM = {
      slug: 'workflow/custom/parent',
      name: 'parent',
      description: '',
      version: 3,
      nodes: [{ id: 'n1', type: 'chain', chain: 'workflow/custom/child' }],
      edges: [],
    };
    const probs = validateGraphSpec(spec).filter((p) => p.includes('子链') || p.includes('chain'));
    expect(probs).toEqual([]);
  });
});