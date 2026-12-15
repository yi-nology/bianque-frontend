// 起始模板合法性契约：向导里的每个非空白模板都必须是「保存前零问题」的 v3 图；
// 空白模板则刻意保留「无入口」问题（提示用户先加节点）。
import { describe, expect, it } from 'vitest';
import { STARTER_TEMPLATES, starterGraphSpec, validateGraphSpec } from './index';

describe('starterGraphSpec', () => {
  it.each(STARTER_TEMPLATES.filter((t) => t.id !== 'blank').map((t) => [t.id] as const))(
    '%s 模板零校验问题',
    (id) => {
      const spec = starterGraphSpec(id, 'workflow/custom/demo', '演示', '');
      expect(validateGraphSpec(spec)).toEqual([]);
    },
  );

  it('blank 是空图且保留无入口校验', () => {
    const spec = starterGraphSpec('blank', 'workflow/custom/demo', '空白', '');
    expect(spec.nodes).toEqual([]);
    expect(spec.edges).toEqual([]);
    expect(validateGraphSpec(spec).some((p) => p.includes('无入口节点'))).toBe(true);
  });

  it('ai 与分析模板同构（4 节点 4 边）', () => {
    const ai = starterGraphSpec('ai', 'workflow/custom/demo', 'AI', '');
    const analysis = starterGraphSpec('analysis', 'workflow/custom/demo', '分析', '');
    expect(ai.nodes).toEqual(analysis.nodes);
    expect(ai.edges).toEqual(analysis.edges);
  });

  it('模板元数据节点/边计数与真实图一致', () => {
    for (const t of STARTER_TEMPLATES) {
      const spec = starterGraphSpec(t.id, 'workflow/custom/demo', t.name, '');
      expect(spec.nodes?.length ?? 0).toBe(t.nodeCount);
      expect(spec.edges?.length ?? 0).toBe(t.edgeCount);
    }
  });
});
