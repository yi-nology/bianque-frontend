// 版本对比逐行 diff（#9）：最小编辑脚本三态 + 统计 + 超限降级。
import { describe, expect, it } from 'vitest';
import { diffLines } from './lineDiff';

const types = (a: string, b: string) => diffLines(a, b).lines.map((l) => l.type);

describe('diffLines', () => {
  it('相同文本全 same，零增删', () => {
    const r = diffLines('a\nb\nc', 'a\nb\nc');
    expect(types('a\nb\nc', 'a\nb\nc')).toEqual(['same', 'same', 'same']);
    expect([r.added, r.removed]).toEqual([0, 0]);
  });

  it('修改一行=一删一增，公共上下文保留 same', () => {
    const r = diffLines('a\nb\nc', 'a\nB\nc');
    expect(types('a\nb\nc', 'a\nB\nc')).toEqual(['same', 'del', 'add', 'same']);
    expect([r.added, r.removed]).toEqual([1, 1]);
  });

  it('纯新增/纯删除', () => {
    expect(types('a', 'a\nb')).toEqual(['same', 'add']);
    expect(types('a\nb', 'a')).toEqual(['same', 'del']);
  });

  it('行号左右各自独立（add 无左行号 / del 无右行号）', () => {
    const r = diffLines('a\nb', 'a\nc\nd');
    const del = r.lines.find((l) => l.type === 'del');
    const adds = r.lines.filter((l) => l.type === 'add');
    expect(del?.leftNo).toBe(2);
    expect(del?.rightNo).toBeUndefined();
    expect(adds.map((l) => l.rightNo)).toEqual([2, 3]);
    expect(adds.every((l) => l.leftNo === undefined)).toBe(true);
  });

  it('超上限降级=整段删除+整段新增（仍诚实标注）', () => {
    const a = Array.from({ length: 2001 }, (_, i) => `l${i}`).join('\n');
    const b = Array.from({ length: 2001 }, (_, i) => `r${i}`).join('\n');
    const r = diffLines(a, b);
    expect(r.degraded).toBe(true);
    expect(r.removed).toBe(2001);
    expect(r.added).toBe(2001);
    expect(r.lines.slice(0, 1)[0].type).toBe('del');
    expect(r.lines.slice(-1)[0].type).toBe('add');
  });
});
