import { describe, expect, it } from 'vitest';
import { parseToolSchema, schemaPropLabel } from './toolSchema';

describe('parseToolSchema 工具入参 schema 解析（批702）', () => {
  it('标准 JSON Schema：properties + required 全解出', () => {
    const raw = JSON.stringify({
      type: 'object',
      properties: {
        host: { type: 'string', description: '目标主机' },
        limit: { type: 'number' },
      },
      required: ['host'],
    });
    const got = parseToolSchema(raw);
    expect(got).not.toBeNull();
    expect(got!.required).toEqual(['host']);
    expect(got!.props.map((p) => p.name)).toEqual(['host', 'limit']);
    expect(got!.props[0]).toMatchObject({ type: 'string', description: '目标主机' });
    expect(got!.props[1].type).toBe('number');
  });

  it('无 properties 只有 required：required 保留、props 空', () => {
    const got = parseToolSchema('{"required":["a"]}');
    expect(got).toEqual({ required: ['a'], props: [] });
  });

  it('非契约形态全 null（渐进增强不阻塞编辑）', () => {
    expect(parseToolSchema('')).toBeNull();
    expect(parseToolSchema(undefined)).toBeNull();
    expect(parseToolSchema('不是 JSON')).toBeNull();
    expect(parseToolSchema('[]')).toBeNull();
    expect(parseToolSchema('{"properties":"坏类型"}')).toBeNull();
    expect(parseToolSchema('{}')).toBeNull();
  });

  it('schemaPropLabel 组装人话标签（必填标记 + 描述）', () => {
    const p = { name: 'host', type: 'string', description: '目标主机' };
    expect(schemaPropLabel(p, ['host'])).toBe('host（string，必填） · 目标主机');
    expect(schemaPropLabel(p, [])).toBe('host（string） · 目标主机');
    expect(schemaPropLabel({ name: 'q', type: 'any', description: '' }, [])).toBe('q（any）');
  });
});
