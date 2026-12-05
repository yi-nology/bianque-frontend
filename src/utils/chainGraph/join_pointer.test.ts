// #27 增量：JSON Pointer 判定域 + join 汇聚规则（前端预检/YAML 往返）。
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { dumpChainSpec, parseChainSpec, validateGraphNode, validateGraphWhen } from './index';

describe('validateGraphWhen pointer', () => {
  it('变量路径 + 指针合法', () => {
    expect(validateGraphWhen({ field: 'n1.output.json', op: 'eq', value: 'high', pointer: '/severity' })).toBe('');
  });
  it('report 必须带指针', () => {
    expect(validateGraphWhen({ field: 'report', op: 'eq', value: 'high' })).toContain('需要 pointer');
  });
  it('指针必须以 / 开头', () => {
    expect(validateGraphWhen({ field: 'n1.output.json', op: 'eq', value: 'x', pointer: 'severity' })).toContain(
      'RFC 6901',
    );
  });
});

describe('validateGraphNode join', () => {
  it('合法 join 通过', () => {
    expect(validateGraphNode({ id: 'n1', type: 'notify', message: 'x', join: 'any' }, 'nodes[0](n1)')).toEqual([]);
  });
  it('非法 join 报错', () => {
    const probs = validateGraphNode({ id: 'n1', type: 'notify', message: 'x', join: 'most' }, 'nodes[0](n1)');
    expect(probs.some((p) => p.includes('非法 join'))).toBe(true);
  });
});

describe('YAML 往返保真（pointer/join）', () => {
  const yaml = `slug: workflow/t
name: t
version: 3
nodes:
  - id: n1
    type: condition
    cases:
      - id: high
        when:
          field: n1.output.json
          op: eq
          value: high
          pointer: /severity
      - id: default
  - id: n2
    type: notify
    message: x
    join: any
edges:
  - from: n1
    to: n2
    port: high
  - from: n1
    to: n2
    port: default
`;
  it('解析保留 pointer/join', () => {
    const vm = parseChainSpec(yaml);
    expect(vm.nodes?.[0].cases?.[0].when?.pointer).toBe('/severity');
    expect(vm.nodes?.[1].join).toBe('any');
  });
  it('序列化保留 pointer/join', () => {
    const out = dumpChainSpec(parseChainSpec(yaml));
    expect(out).toContain('pointer: /severity');
    expect(out).toContain('join: any');
  });
});