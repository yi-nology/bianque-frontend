// 上下文构成**共享读数与明细面板**测试（jsdom）（批次四百七十一改）。
//
// ⚠️ **为什么改写**（批次四百七十一）：会话头的「上下文构成条」已移除
//    （与输入台右端的窗口环纯重复——环的 Popover 弹的是同一块面板，
//     且头部条旁的「窗口 N%」与环心数字是同一个值，实弹都是 4%）。
//    ⇒ 原先测「条组件」的用例随组件一并删除；本文件改为钉**环仍在依赖**的契约：
//      ① 读数从最新一条 context_composition 事件产出；
//      ② 明细面板列出各段的「字数 + 占比」，且占比与字数自洽；
//      ③ 段色走主题变量（--ctx-c*）而非硬编码 hex；
//      ④ 窗口压力（tokens / window / pct）在面板里显形。
//
// @vitest-environment jsdom
import { afterEach, describe, expect, it, beforeEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { ContextUsagePanel, useContextReading, pressureTone, CONTEXT_PRESSURE_HIGH } from './contextComposition';
import { useSessionStore } from '../../store/sessionStore';
import type { WireEvent } from '../../types/domain';

function ev(id: number, segs: Record<string, number>): WireEvent {
  return { id, type: 'context_composition', payload: { agent: 'a', segs } } as unknown as WireEvent;
}

/** 读数 hook 的探针组件（把读数渲染成可断言的文本）。 */
function ReadingProbe() {
  const reading = useContextReading();
  if (!reading) return <span data-testid="none">none</span>;
  return (
    <span data-testid="reading">
      {JSON.stringify({ segs: reading.segs, pressure: reading.pressure })}
    </span>
  );
}

describe('contextComposition 共享读数与面板', () => {
  beforeEach(() => {
    useSessionStore.setState({ events: [] });
  });
  afterEach(() => cleanup());

  it('从最新一条构成事件产出读数（多环节覆盖取最后一条）', () => {
    useSessionStore.setState({
      events: [
        ev(1, { soul: 100, prompt: 100 }),
        ev(2, { prompt: 900 }), // 最新：无 soul 段
      ],
    });
    render(<ReadingProbe />);
    const txt = document.querySelector('[data-testid="reading"]')?.textContent ?? '';
    expect(txt).toContain('"prompt":900');
    expect(txt).not.toContain('soul');
  });

  it('无构成事件时读数为 null（环据此不渲染空环）', () => {
    useSessionStore.setState({ events: [{ id: 2, type: 'text', payload: {} } as unknown as WireEvent] });
    render(<ReadingProbe />);
    expect(document.querySelector('[data-testid="none"]')).toBeTruthy();
  });

  it('有构成事件但段位全空时读数非 null、但无段可显示（面板空、环靠 pressure 判空）', () => {
    // ⚠️ 与「无事件」是两回事：readingOf 对空 segs 返回 {segs:{}, pressure:null}
    //   （`{}` 是合法对象）⇒ 读数非 null。环的判空看的是 **pressure**（无压力读数
    //   ⇒ 不渲染环——空环是噪声），不是 segs 为空。
    useSessionStore.setState({ events: [ev(1, {})] });
    render(<ReadingProbe />);
    const txt = document.querySelector('[data-testid="reading"]')?.textContent ?? '';
    expect(txt).toContain('"segs":{}');
    expect(txt).toContain('"pressure":null');
  });

  it('明细面板列出各段的「字数 · 占比」，占比与字数自洽', () => {
    const segs = { soul: 250, prompt: 5000, defense: 250 };
    render(<ContextUsagePanel segs={segs} pressure={null} />);
    const text = document.body.textContent ?? '';
    // 总计 5500 ⇒ 灵魂 250/5500 = 4.5%
    expect(text).toContain('250 字 · 4.5%');
    expect(text).toContain('5,000 字 · 90.9%');
    expect(text).toContain('合计约 5,500 字符');
  });

  it('段色走主题变量（--ctx-c*），不是硬编码 hex', () => {
    render(<ContextUsagePanel segs={{ soul: 100, prompt: 200 }} pressure={null} />);
    const bgs = Array.from(document.querySelectorAll('.context-usage-swatch')).map(
      (s) => (s as HTMLElement).style.background,
    );
    expect(bgs.length).toBe(2);
    for (const bg of bgs) {
      expect(bg.startsWith('var(--ctx-c')).toBe(true);
    }
  });

  it('窗口压力在面板里显形（tokens / 窗口 / 占比 / 基线）', () => {
    render(
      <ContextUsagePanel
        segs={{ prompt: 1000 }}
        pressure={{ tokens: 4838, window: 128000, pct: 0.04, baseline: 'estimated' }}
      />,
    );
    const text = document.body.textContent ?? '';
    expect(text).toContain('4,838 tokens');
    expect(text).toContain('128,000');
    expect(text).toContain('4%');
    expect(text).toContain('启发式估算');
  });

  it('高水位（≥85%）在面板里显形告警', () => {
    render(
      <ContextUsagePanel
        segs={{ prompt: 1000 }}
        pressure={{ tokens: 120000, window: 128000, pct: 0.94, baseline: 'usage' }}
      />,
    );
    const text = document.body.textContent ?? '';
    expect(text).toContain('高水位');
  });
});

// 批F3：/compact 阈值提示收口——面板在 ≥85% 时主动提示「接近窗口上限，建议 /compact」
//（与环 title 同一句文案、同一份阈值判据，单源声明防两处各判）；
// 压力三档色 token 化（G1 预演）——返回 var(--fn-*) 引用而非硬编码 hex。
describe('contextComposition 阈值 compact 提示与 tone token 化（批F3）', () => {
  beforeEach(() => {
    useSessionStore.setState({ events: [] });
  });
  afterEach(() => cleanup());

  it('≥85% 面板出现「接近窗口上限，建议 /compact」提示', () => {
    render(
      <ContextUsagePanel
        segs={{ prompt: 1000 }}
        pressure={{ tokens: 120000, window: 128000, pct: 0.9, baseline: 'usage' }}
      />,
    );
    expect(document.body.textContent).toContain('接近窗口上限，建议 /compact');
  });

  it('<85% 面板无 compact 提示（40% 常态不惊扰）', () => {
    render(
      <ContextUsagePanel
        segs={{ prompt: 1000 }}
        pressure={{ tokens: 4838, window: 128000, pct: 0.4, baseline: 'estimated' }}
      />,
    );
    expect(document.body.textContent).not.toContain('/compact');
  });

  it('压力色 token 化：三档全返回 var(--fn-*) 主题变量引用，无硬编码 hex（G1 预演）', () => {
    expect(pressureTone(0.9)).toBe('var(--fn-color-danger)');
    expect(pressureTone(0.75)).toBe('var(--fn-color-warning)');
    expect(pressureTone(0.6)).toMatch(/^var\(--/);
    expect(pressureTone(0.6)).not.toMatch(/^#/);
  });

  it('阈值判据单源：high 档常量与后端高水位同源（0.85），面板压力色随档取 var 引用', () => {
    expect(CONTEXT_PRESSURE_HIGH).toBe(0.85);
    render(
      <ContextUsagePanel
        segs={{ prompt: 1000 }}
        pressure={{ tokens: 120000, window: 128000, pct: 0.94, baseline: 'usage' }}
      />,
    );
    const tone = Array.from(document.querySelectorAll('.context-usage-pressure span')).map(
      (s) => (s as HTMLElement).style.color,
    );
    expect(tone.some((c) => c.startsWith('var(--fn-'))).toBe(true);
  });
});
