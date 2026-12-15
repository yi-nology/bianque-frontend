// 画布手工位置（position）round-trip 与布局覆盖：存在即用、缺省自动、脏值忽略。
import { describe, expect, it } from 'vitest';
import { parseChainSpec } from './parse';
import { dumpChainSpec } from './dump';
import { buildGraphDag } from './layout';

const yaml = `version: 3
slug: workflow/custom/x
name: x
nodes:
  - id: n1
    agent: platform/generalist
    instruction: x
    position: {x: 500, y: 200}
  - id: n2
    notify: x
    message: done
edges:
  - from: n1
    to: n2
`;

describe('节点手工位置', () => {
  it('parse/dump round-trip 保留 position', () => {
    const spec = parseChainSpec(yaml);
    expect(spec.nodes?.[0].position).toEqual({ x: 500, y: 200 });
    const again = parseChainSpec(dumpChainSpec(spec));
    expect(again.nodes?.[0].position).toEqual({ x: 500, y: 200 });
  });

  it('手工位置覆盖自动布局，画布宽度让位', () => {
    const spec = parseChainSpec(yaml);
    const dag = buildGraphDag(spec.nodes ?? [], spec.edges ?? []);
    const n1 = dag.nodes.find((n) => n.id === 'n1');
    expect(n1?.x).toBe(500);
    expect(n1?.y).toBe(200);
    expect(dag.width).toBeGreaterThan(500 + (n1?.w ?? 0));
  });

  it('缺省位置走自动布局：横向列（后继在右、同层同 y）', () => {
    const spec = parseChainSpec(yaml.replace('    position: {x: 500, y: 200}\n', ''));
    const dag = buildGraphDag(spec.nodes ?? [], spec.edges ?? []);
    const n1 = dag.nodes.find((n) => n.id === 'n1');
    const n2 = dag.nodes.find((n) => n.id === 'n2');
    expect(n1?.x).not.toBe(500);
    expect(n2!.x).toBeGreaterThan(n1!.x);
    expect(n2!.y).toBe(n1!.y);
    expect(n1?.w).toBe(244);
    expect(n1?.h).toBe(132);
  });

  it('脏位置（非数值）忽略，不阻断解析', () => {
    const spec = parseChainSpec(yaml.replace('{x: 500, y: 200}', '{x: bad, y: 200}'));
    expect(spec.nodes?.[0].position).toBeUndefined();
  });
});
