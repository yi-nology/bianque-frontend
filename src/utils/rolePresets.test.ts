// 专业角色预置库契约：场景覆盖、标识/关键词唯一、agent.yaml 生成字段与解析器行为。
import { describe, expect, it } from 'vitest';
import { load } from 'js-yaml';
import {
  ROLE_PRESETS,
  ROLE_SCENARIOS,
  applyRoleFormToYAML,
  buildRoleAgentYAML,
  buildRoleCloneYAML,
  buildRoleCreateReq,
  parseRoleKeywords,
  parseRoleYAMLForm,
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
      approvalSubject: true,
      dispatchAllow: ['specialists/a'],
      spawnableBy: ['platform/orchestrator'],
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
    expect(yaml).toContain('approval_subject: true');
    expect(yaml).toContain('dispatch_allow: ["specialists/a"]');
    expect(yaml).toContain('spawnable_by: ["platform/orchestrator"]');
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

  it('parseRoleYAMLForm 解析编辑字段（skills 对象形态归一）', () => {
    const form = parseRoleYAMLForm(`name: 示例
route_group: consulting
route_desc: 职责
route_keywords: [a, "b c"]
symptoms:
  - s1
skills:
  - name: skill-a
    version: ">=1.0.0"
  - skill-b
tools:
  - server: platform
    allow: [dispatch_agent]
  - server: sysprobe
temperature: 0.4
max_iterations: 30
target_scope: none
approval_subject: true
dispatch_allow: [specialists/a, specialists/b]
spawnable_by: [platform/orchestrator]
`);
    expect(form).toEqual({
      name: '示例',
      routeGroup: 'consulting',
      routeDesc: '职责',
      keywords: ['a', 'b c'],
      symptoms: ['s1'],
      skills: ['skill-a', 'skill-b'],
      tools: [
        { server: 'platform', allow: ['dispatch_agent'] },
        { server: 'sysprobe', allow: [] },
      ],
      targetScopeNone: true,
      approvalSubject: true,
      dispatchAllow: ['specialists/a', 'specialists/b'],
      spawnableBy: ['platform/orchestrator'],
      temperature: 0.4,
      maxIterations: 30,
    });
    expect(parseRoleYAMLForm('[]')).toBeNull();
    expect(parseRoleYAMLForm('not: [valid')).toBeNull();
  });

  it('applyRoleFormToYAML 原位更新并保留未编辑字段', () => {
    const src = `slug: specialists/x
name: 旧名
layer: expert
kind: llm
temperature: 0.35
max_iterations: 24
prompt_file: prompt.md
tools:
  - server: platform
    allow: [dispatch_agent]
pluggable: true
route_priority: P6
route_group: system
route_keywords: [旧词]
route_desc: 旧职责
`;
    const out = applyRoleFormToYAML(src, {
      name: '新名',
      routeGroup: 'consulting',
      routeDesc: '新职责',
      keywords: ['k1', 'k2'],
      symptoms: [],
      skills: ['skill-a'],
      targetScopeNone: true,
      temperature: 0.5,
      maxIterations: 30,
    });
    const doc = load(out) as Record<string, unknown>;
    expect(doc.slug).toBe('specialists/x');
    expect(doc.name).toBe('新名');
    expect(doc.route_group).toBe('consulting');
    expect(doc.route_desc).toBe('新职责');
    expect(doc.route_keywords).toEqual(['k1', 'k2']);
    expect(doc.symptoms).toBeUndefined();
    expect(doc.skills).toEqual(['skill-a']);
    expect(doc.target_scope).toBe('none');
    expect(doc.temperature).toBe(0.5);
    expect(doc.max_iterations).toBe(30);
    expect(doc.tools).toEqual([{ server: 'platform', allow: ['dispatch_agent'] }]);

    const cleared = applyRoleFormToYAML(out, {
      name: '新名',
      routeGroup: 'consulting',
      routeDesc: '新职责',
      keywords: ['k1'],
      symptoms: [],
      skills: [],
      targetScopeNone: false,
    });
    const doc2 = load(cleared) as Record<string, unknown>;
    expect(doc2.skills).toBeUndefined();
    expect(doc2.target_scope).toBeUndefined();
    expect(doc2.tools).toEqual([{ server: 'platform', allow: ['dispatch_agent'] }]);
    // 显式传 tools 覆盖/清空
    const toolUpdated = applyRoleFormToYAML(out, {
      name: '新名',
      routeGroup: 'consulting',
      routeDesc: '新职责',
      keywords: ['k1'],
      tools: [
        { server: 'sysprobe', allow: ['collect', 'grep'] },
        { server: 'platform', allow: [] },
      ],
    });
    expect((load(toolUpdated) as Record<string, unknown>).tools).toEqual([
      { server: 'sysprobe', allow: ['collect', 'grep'] },
      { server: 'platform', allow: [] },
    ]);
    const toolCleared = applyRoleFormToYAML(toolUpdated, {
      name: '新名',
      routeGroup: 'consulting',
      routeDesc: '新职责',
      keywords: ['k1'],
      tools: [],
    });
    expect((load(toolCleared) as Record<string, unknown>).tools).toBeUndefined();
    const approvalSet = applyRoleFormToYAML(toolCleared, {
      name: '新名',
      routeGroup: 'consulting',
      routeDesc: '新职责',
      keywords: ['k1'],
      approvalSubject: true,
    });
    expect((load(approvalSet) as Record<string, unknown>).approval_subject).toBe(true);
    const approvalCleared = applyRoleFormToYAML(approvalSet, {
      name: '新名',
      routeGroup: 'consulting',
      routeDesc: '新职责',
      keywords: ['k1'],
      approvalSubject: false,
    });
    expect((load(approvalCleared) as Record<string, unknown>).approval_subject).toBeUndefined();
    const collabSet = applyRoleFormToYAML(approvalCleared, {
      name: '新名',
      routeGroup: 'consulting',
      routeDesc: '新职责',
      keywords: ['k1'],
      dispatchAllow: ['specialists/a', ' '],
      spawnableBy: ['platform/orchestrator'],
    });
    const docCollab = load(collabSet) as Record<string, unknown>;
    expect(docCollab.dispatch_allow).toEqual(['specialists/a']);
    expect(docCollab.spawnable_by).toEqual(['platform/orchestrator']);
    const collabCleared = applyRoleFormToYAML(collabSet, {
      name: '新名',
      routeGroup: 'consulting',
      routeDesc: '新职责',
      keywords: ['k1'],
      dispatchAllow: [],
      spawnableBy: [],
    });
    const docCollabCleared = load(collabCleared) as Record<string, unknown>;
    expect(docCollabCleared.dispatch_allow).toBeUndefined();
    expect(docCollabCleared.spawnable_by).toBeUndefined();
    expect(() =>
      applyRoleFormToYAML('[]', {
        name: 'x',
        routeGroup: 'consulting',
        routeDesc: 'x',
        keywords: ['x'],
      }),
    ).toThrow('顶层必须是对象');
  });

  it('buildRoleCloneYAML 改 slug/名称/关键词并保留未编辑字段', () => {
    const src = `slug: specialists/source-role
name: 源角色
layer: expert
kind: llm
temperature: 0.35
max_iterations: 24
prompt_file: prompt.md
tools:
  - server: platform
    allow: [dispatch_agent]
pluggable: true
route_priority: P6
route_group: system
route_keywords: [旧词]
route_desc: 旧职责
`;
    const out = buildRoleCloneYAML(src, {
      dir: 'source-role-copy',
      name: '源角色 副本',
      routeGroup: 'consulting',
      routeDesc: '副本职责',
      keywords: ['新词'],
      symptoms: [],
      skills: ['skill-a'],
      targetScopeNone: true,
      temperature: 0.5,
      maxIterations: 30,
    });
    const doc = load(out) as Record<string, unknown>;
    expect(doc.slug).toBe('specialists/source-role-copy');
    expect(doc.name).toBe('源角色 副本');
    expect(doc.route_group).toBe('consulting');
    expect(doc.route_desc).toBe('副本职责');
    expect(doc.route_keywords).toEqual(['新词']);
    expect(doc.skills).toEqual(['skill-a']);
    expect(doc.target_scope).toBe('none');
    expect(doc.temperature).toBe(0.5);
    expect(doc.max_iterations).toBe(30);
    expect(doc.tools).toEqual([{ server: 'platform', allow: ['dispatch_agent'] }]);
    expect(doc.prompt_file).toBe('prompt.md');
  });
});
