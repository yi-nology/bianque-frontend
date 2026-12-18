// 工具结果输出形态分类测试（批次六百四十）。
import { describe, expect, it } from 'vitest';
import {
  classifyToolOutput,
  isArrayOfRecords,
  isRecord,
  JSON_CARD_MAX_CHARS,
  toolResultFailed,
} from './toolResultDisplay';

describe('classifyToolOutput 保守判据', () => {
  it('合法 JSON 对象/数组 → json', () => {
    expect(classifyToolOutput('{"error":"x"}')).toBe('json');
    expect(classifyToolOutput('[1,2,3]')).toBe('json');
    expect(classifyToolOutput('[{"k":"v"}]')).toBe('json');
    expect(classifyToolOutput('  {"a":1}')).toBe('json'); // 前导空白容忍
  });

  it('裸标量/空串/非 JSON → text（标量无结构可展示）', () => {
    expect(classifyToolOutput('"plain"')).toBe('text');
    expect(classifyToolOutput('42')).toBe('text');
    expect(classifyToolOutput('')).toBe('text');
    expect(classifyToolOutput('plain text output')).toBe('text');
    // prettyMultiline 注入真实换行后的「JSON」语法已坏 → text
    expect(classifyToolOutput('{"log":"line1\n\nline2"}')).toBe('text');
  });

  it('超尺寸护栏 → text（结构化卡在超大载体可读性崩塌）', () => {
    const big = JSON.stringify({ k: 'x'.repeat(JSON_CARD_MAX_CHARS) });
    expect(big.length).toBeGreaterThan(JSON_CARD_MAX_CHARS);
    expect(classifyToolOutput(big)).toBe('text');
  });
});

describe('形状判定', () => {
  it('isRecord / isArrayOfRecords', () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord([])).toBe(false);
    expect(isRecord(null)).toBe(false);
    expect(isArrayOfRecords([{ a: 1 }])).toBe(true);
    expect(isArrayOfRecords([{ a: 1 }, 'str'])).toBe(false); // 混型成员不进迷你表
    expect(isArrayOfRecords([])).toBe(false);
  });
});

describe('toolResultFailed 工具失败判定（保守判据）', () => {
  it('主契约 {"ok":false,"error":...} / run_program error_kind / MCP isError → 失败', () => {
    expect(toolResultFailed('{"ok":false,"error":"配额已达上限"}')).toBe(true);
    expect(toolResultFailed('{"ok":false,"error_kind":"runtime","error":"kaboom"}')).toBe(true);
    expect(toolResultFailed('{"is_error":true,"content":"denied"}')).toBe(true);
    expect(toolResultFailed('{"isError":true}')).toBe(true);
    expect(toolResultFailed('{"error_kind":"runtime"}')).toBe(true);
  });

  it('旧裸错误信封 {"error":"..."} 仅在无数据键时算失败', () => {
    expect(toolResultFailed('{"error":"配额已达上限"}')).toBe(true);
    expect(toolResultFailed('{"error":"x","ok":true}')).toBe(false); // ok:true 显式成功
    expect(toolResultFailed('{"error":"partial","rows":[1,2]}')).toBe(false); // 带数据键不冒认
  });

  it('正常结果/数组/纯文本/坏 JSON → 非失败', () => {
    expect(toolResultFailed('{"ok":true}')).toBe(false);
    expect(toolResultFailed('{"ok":true,"error":""}')).toBe(false);
    expect(toolResultFailed('[{"error":"row-level"}]')).toBe(false);
    expect(toolResultFailed('plain error log text')).toBe(false);
    expect(toolResultFailed('{"broken')).toBe(false);
    expect(toolResultFailed('')).toBe(false);
  });
});
