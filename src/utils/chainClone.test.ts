// 工作流复制/导出工具契约：slug 去重、YAML 字段改写且图定义保真、导出文件名。
import { describe, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { chainExportFileName, cloneChainYAML, suggestCloneSlug } from './chainClone';
import { dumpChainSpec, parseChainSpec } from './chainGraph';

const SRC = dumpChainSpec({
  slug: 'workflow/custom/disk-check',
  name: '磁盘检查',
  description: '原描述',
  version: 3,
  route_priority: 'P5',
  route_group: 'storage',
  route_keywords: ['磁盘检查'],
  nodes: [
    { id: 'n1', type: 'agent', title: '入口', agent: 'specialists/disk' },
    { id: 'n2', type: 'notify', title: '通知', message: '完成' },
  ],
  edges: [{ from: 'n1', to: 'n2' }],
});

describe('chainClone', () => {
  it('suggestCloneSlug 派生 -copy 并在占用时递增后缀', () => {
    expect(suggestCloneSlug('workflow/custom/disk-check', [])).toBe('workflow/custom/disk-check-copy');
    expect(
      suggestCloneSlug('workflow/custom/disk-check', [
        'workflow/custom/disk-check-copy',
        'workflow/custom/disk-check-copy-2',
      ]),
    ).toBe('workflow/custom/disk-check-copy-3');
    // 非 custom 前缀的源 slug 归一到 custom 命名空间
    expect(suggestCloneSlug('workflow/other-name', [])).toBe('workflow/custom/other-name-copy');
  });

  it('cloneChainYAML 改写身份字段并保留节点/边/路由声明', () => {
    const out = cloneChainYAML(SRC, {
      slug: 'workflow/custom/disk-check-copy',
      name: '磁盘检查 副本',
      description: '副本描述',
    });
    const spec = parseChainSpec(out);
    expect(spec.slug).toBe('workflow/custom/disk-check-copy');
    expect(spec.name).toBe('磁盘检查 副本');
    expect(spec.description).toBe('副本描述');
    expect(spec.version).toBe(3);
    expect(spec.route_priority).toBe('P5');
    expect(spec.route_group).toBe('storage');
    expect(spec.route_keywords).toEqual(['磁盘检查']);
    expect(spec.nodes?.map((n) => n.id)).toEqual(['n1', 'n2']);
    expect(spec.nodes?.[0].agent).toBe('specialists/disk');
    expect(spec.edges).toEqual([{ from: 'n1', to: 'n2' }]);
  });

  it('cloneChainYAML 对坏 YAML / 已退役 v2 抛错', () => {
    expect(() => cloneChainYAML('not: [valid', { slug: 'workflow/custom/x', name: 'x', description: '' })).toThrow();
    expect(() =>
      cloneChainYAML('slug: workflow/custom/old\nname: old\nversion: 2\nsteps: []\n', {
        slug: 'workflow/custom/old-copy',
        name: 'old',
        description: '',
      }),
    ).toThrow();
    expect(load(SRC)).toBeTruthy();
  });

  it('chainExportFileName 清理 slug 为安全文件名', () => {
    expect(chainExportFileName('workflow/custom/disk-check')).toBe('workflow-custom-disk-check.yaml');
    expect(chainExportFileName('///')).toBe('workflow.yaml');
  });
});
