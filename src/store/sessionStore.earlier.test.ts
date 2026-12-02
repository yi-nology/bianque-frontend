// @vitest-environment jsdom
// 「加载更早」补页（批二百九十三追一）单测：游标=最小非锚点事件（锚点豁免使窗头
// 恒有会话起点锚点，拿它当游标永远空页）、补页合并去重升序、eventsDropped 回收递减、
// 短页判尽/满页零新增不判尽、补回帧裁剪豁免（live 新帧不再裁掉用户补的历史）、
// 切会话复位与回包迟到不串台。
// 批G3 追加渲染面回归钉（jsdom）：补页前后已渲染行 DOM 节点身份稳定（行 key=事件 id
// 的行为等价——React key 不落 DOM，节点同引用即 key 未错位）、fade-up 动画节点不重挂、
// 已展开 details 展开态保留。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { App as AntApp } from 'antd';
import { useSessionStore } from './sessionStore';
import { listEventsBefore } from '../api/sessions';
import { EventTimeline } from '../components/timeline/EventTimeline';
import type { SessionView, StepView } from '../types/api';
import type { WireEvent } from '../types/domain';

vi.mock('../api/sessions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/sessions')>();
  return { ...actual, listEventsBefore: vi.fn() };
});

function ev(id: number, type = 'tool_result'): WireEvent {
  return { id, type, session_id: 's1', occurred_at: '2026-10-01T10:00:00Z', payload: {} } as unknown as WireEvent;
}

const mockedBefore = vi.mocked(listEventsBefore);

describe('sessionStore 加载更早补页', () => {
  beforeEach(() => {
    useSessionStore.getState().clearSelected(); // 兼清 earlierLoadedIds 豁免集（模块级）
    useSessionStore.setState({ selectedId: 's1', earlierLoading: false, earlierExhausted: false });
    mockedBefore.mockReset();
  });

  it('补页合并去重升序 + eventsDropped 回收递减；短页判尽', async () => {
    useSessionStore.setState({ events: [ev(10, 'user_input'), ev(100)], eventsDropped: 50 });
    mockedBefore.mockResolvedValue([ev(10, 'user_input'), ev(50), ev(60)]); // id 10 已在场去重
    await useSessionStore.getState().loadEarlier();
    const s = useSessionStore.getState();
    expect(mockedBefore).toHaveBeenCalledWith('s1', 100, 500); // 游标=最小非锚点 100（不是窗头锚点 10）
    expect(s.events.map((e) => e.id)).toEqual([10, 50, 60, 100]);
    expect(s.eventsDropped).toBe(48); // 回收 2 帧（地板 0 之上照减）
    expect(s.earlierExhausted).toBe(true); // 3 条短页=已到会话起点
  });

  it('满页零新增（回放进行中重叠页）不判尽', async () => {
    // 窗内已含 1..500 全部帧；补页回 500 条全是重叠 → 零回收、不判尽
    useSessionStore.setState({
      events: Array.from({ length: 500 }, (_, i) => ev(i + 1)),
      eventsDropped: 5,
    });
    mockedBefore.mockResolvedValue(Array.from({ length: 500 }, (_, i) => ev(i + 1)));
    await useSessionStore.getState().loadEarlier();
    const s = useSessionStore.getState();
    expect(s.events).toHaveLength(500);
    expect(s.eventsDropped).toBe(5); // 零回收不动
    expect(s.earlierExhausted).toBe(false); // 满页不判尽：游标推进后可再试
  });

  it('窗内全锚点=无缺段，不发请求直接判尽', async () => {
    useSessionStore.setState({ events: [ev(1, 'session_created'), ev(2, 'user_input')], eventsDropped: 0 });
    await useSessionStore.getState().loadEarlier();
    expect(mockedBefore).not.toHaveBeenCalled();
    expect(useSessionStore.getState().earlierExhausted).toBe(true);
  });

  it('补回帧裁剪豁免：live 新帧触发头部裁剪时保留用户补的历史', async () => {
    // 窗内 1000 帧（id 500..1499）已到 MAX_EVENTS；补回 100/200 后新帧 1500 触发裁剪
    useSessionStore.setState({
      events: Array.from({ length: 1000 }, (_, i) => ev(i + 500)),
      eventsDropped: 499,
    });
    mockedBefore.mockResolvedValue([ev(100), ev(200)]);
    await useSessionStore.getState().loadEarlier();
    expect(useSessionStore.getState().events).toHaveLength(1002);
    useSessionStore.getState().applyEvent(ev(1500));
    const s = useSessionStore.getState();
    const ids = s.events.map((e) => e.id);
    expect(ids).toContain(100); // 补回帧豁免
    expect(ids).toContain(200);
    expect(ids).not.toContain(500); // 未保护的窗头被裁（溢出段只留豁免+锚点）
    expect(s.eventsDropped).toBe(498); // 记账：补页回收 -2（497）+ 新帧裁 1（+1）=498
  });

  it('切会话复位：loading/exhausted 清零，回包迟到不串台', async () => {
    useSessionStore.setState({ events: [ev(100)], eventsDropped: 3 });
    let release: (v: WireEvent[]) => void = () => {};
    mockedBefore.mockReturnValue(new Promise((res) => (release = res)));
    const p = useSessionStore.getState().loadEarlier();
    useSessionStore.getState().selectSession('s2');
    release([ev(50)]);
    await p;
    const s = useSessionStore.getState();
    expect(s.events).toHaveLength(0); // s2 复位后未被 s1 回包污染
    expect(s.earlierLoading).toBe(false);
    expect(s.earlierExhausted).toBe(false);
    expect(s.eventsDropped).toBe(0);
  });
});

describe('sessionStore loadEarlierAll 终态自动补全（批647 F2）', () => {
  beforeEach(() => {
    useSessionStore.getState().clearSelected();
    useSessionStore.setState({ selectedId: 's1', earlierLoading: false, earlierExhausted: false });
    mockedBefore.mockReset();
  });

  it('循环补页到判尽：多页历史全部落窗（长会话早期步骤观测还原）', async () => {
    // 窗内已有尾部 1 页（id 2001..2500）；更早还有 3 页（1501..2000 / 1001..1500 / 501..1000），
    // 第 4 页到会话起点只剩 2 条（id 1..2）→ 短页判尽
    useSessionStore.setState({ events: Array.from({ length: 500 }, (_, i) => ev(i + 2001)) });
    let page = 0;
    mockedBefore.mockImplementation(async (_sid: string, _before: number) => {
      page += 1;
      const hi = 2001 - page * 500;
      const n = page <= 3 ? 500 : 2;
      return Array.from({ length: n }, (_, i) => ev(hi + i));
    });
    await useSessionStore.getState().loadEarlierAll();
    const s = useSessionStore.getState();
    expect(mockedBefore).toHaveBeenCalledTimes(4);
    expect(s.events).toHaveLength(2002); // 500 窗内 + 3 满页 + 2 短页
    expect(s.events[0].id).toBe(1); // 会话起点也进窗
    expect(s.earlierExhausted).toBe(true);
  });

  it('页数上限：病理性超长会话不无限翻页', async () => {
    useSessionStore.setState({ events: Array.from({ length: 500 }, (_, i) => ev(i + 999999)) });
    let base = 900000; // 每页 500 条全新鲜帧（都带进展），永不短页
    mockedBefore.mockImplementation(async () => {
      const rows = Array.from({ length: 500 }, (_, i) => ev(base - i));
      base -= 500;
      return rows;
    });
    await useSessionStore.getState().loadEarlierAll(3);
    expect(mockedBefore).toHaveBeenCalledTimes(3); // 恰好 3 页后止步
    expect(useSessionStore.getState().earlierExhausted).toBe(false);
  });

  it('无进展守卫：补页失败（不判尽零新增）止步不空转', async () => {
    useSessionStore.setState({ events: [ev(100)] });
    mockedBefore.mockRejectedValue(new Error('network down'));
    await useSessionStore.getState().loadEarlierAll(20);
    expect(mockedBefore).toHaveBeenCalledTimes(1); // 失败一次即止步，不原地重试 20 次
    expect(useSessionStore.getState().earlierExhausted).toBe(false);
  });

  it('切会话守卫：循环中途切走，不为新会话继续补页', async () => {
    useSessionStore.setState({ events: [ev(200)] });
    let calls = 0;
    mockedBefore.mockImplementation(async () => {
      calls += 1;
      if (calls === 1) {
        useSessionStore.getState().selectSession('s2'); // 第一页回包前切走
        return [ev(100)];
      }
      return [ev(50)];
    });
    await useSessionStore.getState().loadEarlierAll(10);
    expect(mockedBefore).toHaveBeenCalledTimes(1); // 第二轮检测 sid 不符即止
  });
});

// ── 批G3：补页态行稳定 key（渲染面回归钉，spec §4.3 验收判据即断言本体）──
//
// 行 key 用 key={i}（数组序）时，「加载更早」在窗头上方补页会让全场行索引错位：
// React 按 key 复用旧 DOM 节点去装**新**内容 ⇒ 旧行的内容节点（含 fade-up 动画节点、
// 已展开的 <details>）被销毁重建——展开态丢失、入场动画整列重播。改用事件 id 做 key
// 后行身份与底层内容绑定，补页只新增行、不动旧行。
//
// 判据=DOM 节点身份（isConnected / 同引用）：React key 不落 DOM，节点前后同引用
// 即 key 前后相等的可观测等价。details 取「已废弃轮结论卡」——时间线上唯一用原生
// details 保展开态的面（open 态在 DOM 内存里，重挂即丢）。
describe('EventTimeline 补页态行稳定 key（批G3）', () => {
  const T0 = '2026-10-01T10:00:00Z';
  const T1 = '2026-10-01T10:05:00Z';
  const T15 = '2026-10-01T10:06:00Z';
  const T2 = '2026-10-01T10:08:00Z';
  const T25 = '2026-10-01T10:09:00Z';
  const T3 = '2026-10-01T10:10:00Z';

  const evAt = (id: number, type: string, at: string, payload: Record<string, unknown> = {}): WireEvent =>
    ({ id, type, level: 'info', session_id: 's1', occurred_at: at, payload }) as unknown as WireEvent;

  const stepAt = (id: number, report: string, startedAt: string, finishedAt: string): StepView =>
    ({
      id,
      agent_slug: 'specialists/diag',
      step_type: 'diagnose',
      status: 'succeeded',
      error: '',
      report,
      parent_step_id: 0,
      seq: id,
      depth: 1,
      started_at: startedAt,
      finished_at: finishedAt,
    }) as unknown as StepView;

  beforeEach(() => {
    useSessionStore.getState().clearSelected();
    mockedBefore.mockReset();
  });
  afterEach(() => cleanup());

  it('「加载更早」上方补页：已渲染行节点身份稳定、已展开 details 保留、fade-up 不重挂', async () => {
    // 两轮对话 + 两个带报告的顶层环节：第一轮结论晚于它又有新提问 ⇒ 「已废弃」
    // details 卡（tail 覆盖的是第二轮结论，第一轮以历史结论外露）；窗内尾条
    // tool_result 作补页游标（窗头 user_input 锚点豁免）。
    useSessionStore.setState({
      selectedId: 's1',
      session: { session_id: 's1', case_id: 'c1', status: 'succeeded', creator: 'tester' } as unknown as SessionView,
      steps: [stepAt(1, '第一轮结论文本', T1, T15), stepAt(2, '第二轮结论文本', T2, T25)],
      events: [
        evAt(10, 'user_input', T1, { text: '第一问' }),
        evAt(50, 'user_input', T2, { text: '第二问' }),
        evAt(60, 'tool_result', T3, { output: 'ok' }),
      ],
      approvals: {},
      report: null,
      reportDeltas: null,
      connected: true,
      eventsDropped: 3,
      earlierLoading: false,
      earlierExhausted: false,
      deltas: {},
      thinkSpans: {},
    });

    // 本文件是 .ts（历史名），JSX 不可用 → createElement 装配（语义同 <AntApp><EventTimeline/></AntApp>）
    render(createElement(AntApp, null, createElement(EventTimeline)));

    const details = document.querySelector('details.round-report--superseded') as HTMLDetailsElement | null;
    expect(details).not.toBeNull(); // 废弃结论卡在场（details 形态）
    details!.open = true; // 用户已展开（DOM 态，无 React 状态——重挂即丢）
    const fade = document.querySelector('[data-jump="ev-10"] .fade-up');
    expect(fade).not.toBeNull(); // 第一问行的 fade-up 动画节点

    // 补页：窗头 user_input(10) 之前插入更早一问 ⇒ key={i} 时全场行索引错位
    mockedBefore.mockResolvedValue([evAt(5, 'user_input', T0, { text: '更早一问' })]);
    await act(async () => {
      await useSessionStore.getState().loadEarlier();
    });
    // 投影面经 100ms 节流采样（useThrottledValue），等新行真正渲染进 DOM
    await waitFor(() => {
      expect(document.querySelector('[data-jump="ev-5"]')).not.toBeNull();
    }, { timeout: 3000 });

    // 行身份判据：同一事件 id 的行前后是同一个 DOM 节点（key 相等的可观测等价）
    expect(fade!.isConnected).toBe(true); // fade-up 未销毁重建 ⇒ 动画不重播
    expect(fade!.closest('[data-jump="ev-10"]')).not.toBeNull(); // 行内容未错位
    expect(document.querySelector('details.round-report--superseded')).toBe(details); // 同一节点
    expect(details!.open).toBe(true); // 已展开态保留
  });
});
