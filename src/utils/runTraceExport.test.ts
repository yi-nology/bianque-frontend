// buildTraceText 单测：头部元信息/多行摘要缩进续行/空级与空执行者的行格式。
import { describe, expect, it } from 'vitest';
import { buildTraceText } from './runTraceExport';

describe('buildTraceText', () => {
  it('拼头部与行格式', () => {
    const text = buildTraceText([
      { at: '2026-12-20 10:00:00', type: 'tool.call', level: 'info', agent: 'analyst', text: 'kube getting nodes' },
      { at: '2026-12-20 10:00:05', type: 'tool.result', text: 'ok' },
    ]);
    const lines = text.split('\n');
    expect(lines[0]).toBe('# 扁鹊运行轨迹导出');
    expect(lines[3]).toBe('2026-12-20 10:00:00 [info] tool.call analyst: kube getting nodes');
    expect(lines[4]).toBe('2026-12-20 10:00:05 tool.result ok');
  });

  it('多行摘要缩进续行', () => {
    const text = buildTraceText([{ at: 't', type: 'report', text: 'L1\nL2' }]);
    const lines = text.split('\n');
    expect(lines[3]).toBe('t report L1');
    expect(lines[4]).toBe('    L2');
  });

  it('空列表也有头部', () => {
    expect(buildTraceText([]).split('\n').length).toBe(3);
  });
});
