// 产物声明 / 依赖门（M4-D）前端镜像：键形态/去重/图内产者上游/外部产物放行/往返。
import { describe, expect, it } from 'vitest';
import { validateGraph, validateGraphNode } from './index';
import { validateArtifactKeys } from './validate';
import { dumpChainSpec, parseChainSpec } from './index';
import type { GraphEdgeVM, GraphNodeVM } from './index';

const agent = (id: string, over: Partial<GraphNodeVM> = {}): GraphNodeVM => ({
  id, type: 'agent', agent: 'a', instruction: 'x', ...over,
});

describe('产物键校验（Go validateArtifactKeys 镜像）', () => {
  it('形态/空键/重复', () => {
    const probs = validateArtifactKeys(
      { id: 'n1', type: 'agent', produces: ['ok.key', 'bad key!'], needs: ['', 'ok.key', 'ok.key'] },
      'nodes[0](n1)',
    ).join(';');
    expect(probs).toContain('produces 键 "bad key!" 非法');
    expect(probs).toContain('needs 含空键');
    expect(probs).toContain('needs 键 "ok.key" 重复');
  });

  it('validateGraphNode 汇总产物键问题', () => {
    const probs = validateGraphNode(agent('n1', { needs: ['x y'] }), 'nodes[0](n1)');
    expect(probs.join(';')).toContain('needs 键 "x y" 非法');
  });
});

describe('图级依赖门（Go validateArtifactGraph 镜像）', () => {
  it('产者在上游：合法', () => {
    const nodes = [agent('p', { produces: ['disk.clean'] }), agent('c', { needs: ['disk.clean'] })];
    const edges: GraphEdgeVM[] = [{ from: 'p', to: 'c' }];
    expect(validateGraph(nodes, edges)).toEqual([]);
  });

  it('产者在下游：依赖门永不满足', () => {
    const nodes = [agent('c', { needs: ['disk.clean'] }), agent('p', { produces: ['disk.clean'] })];
    const edges: GraphEdgeVM[] = [{ from: 'c', to: 'p' }];
    expect(validateGraph(nodes, edges).join(';')).toContain('图内产者不在上游');
  });

  it('外部产物（无图内产者）放行；自产自用阻断', () => {
    expect(validateGraph([agent('c', { needs: ['external.report'] })], [])).toEqual([]);
    expect(validateGraph([agent('c', { produces: ['x'], needs: ['x'] })], []).join(';')).toContain('图内产者不在上游');
  });
});

describe('produces/needs YAML 往返', () => {
  it('parse→dump→parse 无损', () => {
    const yaml = `slug: workflow/custom/p
name: p
version: 3
nodes:
  - id: n1
    agent: a
    instruction: x
    produces:
      - disk.report
    needs:
      - disk.plan
edges: []
`;
    const spec = parseChainSpec(yaml);
    expect(spec.nodes?.[0].produces).toEqual(['disk.report']);
    expect(spec.nodes?.[0].needs).toEqual(['disk.plan']);
    const out = dumpChainSpec(spec);
    expect(out).toContain('disk.report');
    expect(parseChainSpec(out).nodes?.[0].needs).toEqual(['disk.plan']);
  });
});
