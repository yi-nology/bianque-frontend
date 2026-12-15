// 专业角色预置库契约：场景覆盖、标识/关键词唯一、agent.yaml 生成字段与解析器行为。
import { describe, expect, it } from 'vitest';
import {
  ROLE_PRESETS,
  ROLE_SCENARIOS,
  buildRoleAgentYAML,
  buildRoleCreateReq,
  parseRoleKeywords,
  pickRouteGroup,
} from './rolePresets';

describe('角色预置库', () => {
  it('覆盖运维/研发/产品数据三类场景，且 id/name 唯一', () => {
    expect(ROLE_SCENARIOS.map((s) => s.id)).toEqual(['ops', 'dev', 'product']);
    for (const s of ROLE_SCENARIOS) {
      expect(ROLE_PRESETS.filter((p) => p.scenario === s.id).length).toBeGreaterThanOrEqual(4);
    }
    expect(new Set(ROLE_PRESETS.map((p) => p.id)).size).toBe(ROLE_PRESETS.length);
    expect(new Set(ROLE_PRESETS.map((p) => p.name)).size).toBe(ROLE_PRESETS.length);
  });

  it('每个预置提示词/职责/关键词齐备，关键词全局不重复', () => {
    const keywords = new Set<string>();
    for (const p of ROLE_PRESETS) {
      expect(p.name.trim().length).toBeGreaterThan(0);
      expect(p.title.trim().length).toBeGreaterThan(0);
      expect(p.title.length).toBeLessThanOrEqual(160);
      expect(p.prompt.trim().length).toBeGreaterThan(0);
      expect(p.routeGroup.trim().length).toBeGreaterThan(0);
      expect(p.keywords.length).toBeGreaterThan(0);
      for (const kw of p.keywords) {
        expect(keywords.has(kw)).toBe(false);
        keywords.add(kw);
      }
    }
  });

  it('运维预置需要主机/集群目标，其余场景免目标确认', () => {
    for (const p of ROLE_PRESETS) {
      expect(!!p.targetScopeNone).toBe(p.scenario !== 'ops');
    }
  });

  it('buildRoleAgentYAML 生成加载器必填字段', () => {
    const yaml = buildRoleAgentYAML({
      dir: 'sre-engineer',
      name: 'SRE 运维工程师',
      routeGroup: 'system',
      routeDesc: '可靠性',
      keywords: ['SRE 值班'],
      symptoms: ['服务不稳'],
      skills: ['skill-a'],
      targetScopeNone: false,
    });
    expect(yaml).toContain('slug: "specialists/sre-engineer"');
    expect(yaml).toContain('kind: llm');
    expect(yaml).toContain('prompt_file: prompt.md');
    expect(yaml).toContain('max_iterations: 24');
    expect(yaml).toContain('skills: ["skill-a"]');
    expect(yaml).toContain('route_priority: P6');
    expect(yaml).toContain('route_group: system');
    expect(yaml).toContain('route_keywords: ["SRE 值班"]');
    expect(yaml).toContain('symptoms: ["服务不稳"]');
    expect(yaml).not.toContain('target_scope: none');
  });

  it('buildRoleCreateReq：默认平台级 _shared，targetScopeNone 落 target_scope: none', () => {
    const req = buildRoleCreateReq({
      pack: '',
      dir: 'product-manager',
      name: '产品经理',
      routeGroup: 'consulting',
      routeDesc: '需求分析',
      keywords: ['产品需求文档'],
      targetScopeNone: true,
      prompt: '你好',
    });
    expect(req.pack).toBe('_shared');
    expect(req.dir).toBe('product-manager');
    expect(req.content).toContain('target_scope: none');
    expect(req.prompt).toBe('你好');
  });

  it('parseRoleKeywords 支持逗号/顿号/分号/换行并去重保序', () => {
    expect(parseRoleKeywords('A, B，C、D;E\nF、A')).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
    expect(parseRoleKeywords('  ')).toEqual([]);
  });

  it('pickRouteGroup 按合法清单回落', () => {
    expect(pickRouteGroup('consulting', [])).toBe('consulting');
    expect(pickRouteGroup('kubernetes', ['system', 'kubernetes'])).toBe('kubernetes');
    expect(pickRouteGroup('monitoring', ['system', 'consulting'])).toBe('consulting');
    expect(pickRouteGroup('monitoring', ['system', 'storage'])).toBe('system');
  });
});
