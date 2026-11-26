import { describe, expect, it } from 'vitest';
import { validateEvalTsv } from './evalTsv';

describe('validateEvalTsv 评测 TSV 客户端预检（批702）', () => {
  const ok5 = 'cpu\tincident\tlocalhost\t负载高\t提示';
  const ok6 = 'cpu\tincident\tlocalhost\t负载高\t提示\tspecialists/memory-analysis';

  it('5/6 列合法行通过并计行数（空行跳过）', () => {
    expect(validateEvalTsv(`${ok5}\n\n${ok6}`)).toEqual({ ok: true, rows: 2, error: '' });
  });

  it('列数错误带行号拦截', () => {
    const got = validateEvalTsv(`${ok5}\na\tb\tc`);
    expect(got.ok).toBe(false);
    expect(got.error).toContain('第 2 行');
    expect(got.error).toContain('3 列');
  });

  it('空 id / 空 input 拦截', () => {
    expect(validateEvalTsv('\tincident\tlocalhost\t负载高\t提示').ok).toBe(false);
    expect(validateEvalTsv('cpu\tincident\tlocalhost\t\t提示').error).toContain('input');
  });

  it('第 6 列坏 slug 形态拦截', () => {
    const got = validateEvalTsv('cpu\tincident\tlocalhost\t负载高\t提示\t路由 A');
    expect(got.ok).toBe(false);
    expect(got.error).toContain('expect_routes');
  });

  it('空内容拦截', () => {
    expect(validateEvalTsv('\n\n').ok).toBe(false);
    expect(validateEvalTsv('').error).toContain('内容为空');
  });
});
