// 子链节点往返（M4-C）：parse→dump→parse 必须无损保留 chain slug——
// 编辑器保存走 dumpChainSpec，漏序列化=保存即丢字段（画布空白仍能存、运行期必失败）。
import { describe, expect, it } from 'vitest';
import { dumpChainSpec, parseChainSpec } from './index';

describe('子链节点往返（M4-C）', () => {
  it('chain slug parse→dump→parse 无损', () => {
    const yaml = `slug: workflow/custom/parent
name: parent
version: 3
nodes:
  - id: n1
    type: chain
    chain: workflow/custom/child
edges: []
`;
    const spec = parseChainSpec(yaml);
    expect(spec.nodes?.[0]?.chain).toBe('workflow/custom/child');
    const out = dumpChainSpec(spec);
    expect(out).toContain('chain: workflow/custom/child');
    expect(parseChainSpec(out).nodes?.[0]?.chain).toBe('workflow/custom/child');
  });
});
