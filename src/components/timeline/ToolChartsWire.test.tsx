// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { obsFromEvent } from '../../runtime/projections/mappers';
import { RoundFeed } from './ObservationFeed';
import type { WireEvent } from '../../types/domain';

// 批六七四 事件面图表透传钉测（真实会话 sess-1124-c7hu4meg 夹具）：
// rev29 服务端把 render/charts.yaml 合成的 ChartSpec 挂进 tool_result 事件 payload，
// 前端链路 obsFromEvent → RoundFeed/RoundBlock → ToolCharts 必须原样渲染出图。
const fixture = JSON.parse(
  readFileSync('src/components/timeline/__fixtures__-charted-events.json', 'utf8'),
) as { calls: WireEvent[]; results: WireEvent[] };

describe('tool_result 事件 charts 透传（真实夹具）', () => {
  it('obsFromEvent 保留 charts（line×2 与 bar×4）', () => {
    const obs = fixture.results.map((e) => obsFromEvent(e)).filter(Boolean);
    const withCharts = obs.filter((o) => o?.type === 'tool-result' && Array.isArray(o.charts) && o.charts.length > 0);
    expect(withCharts.length).toBe(2);
    const sizes = withCharts.map((o) => (o as { charts: unknown[] }).charts.length).sort();
    expect(sizes).toEqual([2, 4]);
  });

  it('配对轮（call+result 同 call_id）：RoundBlock 出图', () => {
    const items = [...fixture.calls, ...fixture.results]
      .map((e) => obsFromEvent(e))
      .filter((o): o is NonNullable<typeof o> => o !== null);
    const { container } = render(<RoundFeed items={items} />);
    expect(container.querySelectorAll('.chart-enter').length).toBeGreaterThan(0);
  });

  it('孤儿 result（无前置 call）：else 分支也必须带 charts（回归钉：防配对失败即丢图）', () => {
    const items = fixture.results
      .map((e) => obsFromEvent(e))
      .filter((o): o is NonNullable<typeof o> => o !== null);
    const { container } = render(<RoundFeed items={items} />);
    // observationRounds 的 else 分支（无 pending 配对）此前不带 charts ⇒ 出图为 0。
    // 本断言钉死正确语义：无论配对与否，工具结果的 charts 都必须渲染。
    expect(container.querySelectorAll('.chart-enter').length).toBeGreaterThan(0);
  });
});
