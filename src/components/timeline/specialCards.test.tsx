// 会话专项卡对等用例（M2b，G34「保留项全部有对应用例」缺口补齐）：SpawnCard/
// VerdictCard/ArtifactCard/SpillViewer/NoticeNode/AutomationSuggestCard/SpecialistGroup。
// 行为逐字断言（不加新功能），API 全 mock。
// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../api/artifacts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/artifacts')>();
  return { ...actual, downloadArtifact: vi.fn() };
});
vi.mock('../../api/sessions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/sessions')>();
  return { ...actual, getSessionSpillContent: vi.fn() };
});
vi.mock('../../hooks/useExpertNames', () => ({
  useExpertNames: () => (slug: string) => slug,
}));

import { downloadArtifact } from '../../api/artifacts';
import { getSessionSpillContent } from '../../api/sessions';
import { SpawnCard } from './SpawnCard';
import VerdictCard from './VerdictCard';
import { ArtifactCard } from './ArtifactCard';
import { SpillViewer } from './SpillViewer';
import { NoticeNode } from './NoticeNode';
import { AutomationSuggestCard } from './AutomationSuggestCard';
import { SpecialistGroup } from './SpecialistGroup';
import { useSessionStore } from '../../store/sessionStore';
import type { StepNodeVM, WireEvent } from '../../types/domain';

const wrap = (ui: ReactElement) => render(<AntApp>{ui}</AntApp>);
const ev = (over: Record<string, unknown> = {}) =>
  ({ id: 1, type: 'x', level: 'info', session_id: 's1', occurred_at: '2026-12-02T10:00:00Z', ...over }) as WireEvent;

afterEach(() => cleanup());
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

describe('SpawnCard 派工进行式卡', () => {
  it('进行中：派工名+勘探标+spinner；收口：完成+耗时', () => {
    const { container, rerender } = render(<SpawnCard caller="main" target="platform/kylin" mode="explore" detail="排查磁盘" running />);
    expect(container.textContent).toContain('派工 kylin');
    expect(container.textContent).toContain('勘探');
    expect(container.textContent).toContain('进行中');
    rerender(<SpawnCard caller="main" target="platform/kylin" mode="single" detail="排查磁盘" running={false} status="ok" latencyMs={1200} />);
    expect(container.textContent).toContain('完成');
    expect(container.textContent).toContain('1.2s');
  });
});

describe('VerdictCard 结论合议卡', () => {
  it('逐份裁决徽章 + 置信度/触发门/校准/漏裁补记', () => {
    const { container } = render(
      <VerdictCard
        node={{
          kind: 'verdict',
          stances: [
            { agent: 'kylin', stance: 'adopt', reason: '证据充分' },
            { agent: 'ops', stance: 'dispute' },
          ],
          confidence: 'high',
          trigger: 'action_conflict',
          calibration: 'clamped_over',
          coverageGap: ['ops'],
          ev: ev({ payload: {} }),
        }}
      />,
    );
    expect(container.textContent).toContain('结论合议');
    expect(container.textContent).toContain('kylin');
    expect(container.textContent).toContain('ops');
    expect(container.textContent).toContain('漏裁补记·1');
  });

  it('跳过态：payload.skipped 就一句话，不渲染徽章', () => {
    const { container } = render(
      <VerdictCard node={{ kind: 'verdict', stances: [], confidence: '', ev: ev({ payload: { skipped: '证据不足' } }) }} />,
    );
    expect(container.textContent).toContain('合议跳过（证据不足）');
    expect(container.textContent).not.toContain('结论合议');
  });
});

describe('ArtifactCard 产物登记卡', () => {
  it('kind/标题/版本体积齐出，点下载调产物端点', async () => {
    vi.mocked(downloadArtifact).mockResolvedValue(undefined as never);
    wrap(
      <ArtifactCard
        item={{ kind: 'artifact', artifactID: 'art-1', artifactKind: 'script', title: 'fix.sh', seq: 2, size: 1536, ev: ev() }}
      />,
    );
    expect(screen.getByText('脚本')).toBeTruthy();
    expect(screen.getByText('fix.sh')).toBeTruthy();
    expect(screen.getByText(/v2 · 1\.5KB/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '下载 fix.sh v2' }));
    await waitFor(() => expect(downloadArtifact).toHaveBeenCalledWith('art-1', 'fix.sh.v2'));
  });
});

describe('SpillViewer 溢出存档取回', () => {
  it('打开即按 selectedId 取首屏；下一页带 offset；eof 后禁用', async () => {
    useSessionStore.setState({ selectedId: 's1' });
    vi.mocked(getSessionSpillContent).mockResolvedValue({
      name: 'log', offset: 0, bytes: 16, total: 32, eof: false, content: '第一页内容', next_offset: 16,
    } as never);
    render(<SpillViewer locator="spill://log" open onClose={() => {}} />);
    expect(await screen.findByText('第一页内容')).toBeTruthy();
    expect(getSessionSpillContent).toHaveBeenCalledWith('s1', 'spill://log', 0, 8192);
    fireEvent.click(screen.getByRole('button', { name: /下一页/ }));
    await waitFor(() => expect(getSessionSpillContent).toHaveBeenLastCalledWith('s1', 'spill://log', 16, 8192));
  });
});

describe('NoticeNode 杂项事件节点', () => {
  it('subtle=弱化单行；非 subtle=Alert 提示条', () => {
    const { container, rerender } = render(<NoticeNode level="warn" text="调度拒绝" subtle />);
    expect(container.querySelector('.ant-alert')).toBeNull();
    expect(container.textContent).toContain('调度拒绝');
    rerender(<NoticeNode level="warn" text="调度拒绝" subtle={false} />);
    expect(container.querySelector('.ant-alert-warning')).toBeTruthy();
  });
});

describe('AutomationSuggestCard 定时化建议卡', () => {
  it('草稿摘要显示；忽略后本地记忆不再显示', () => {
    const draft = { title: '每日巡检', entry: 'chain:patrol', input: '巡检一遍', host: 'web-1', cron_hint: '每天 09:00' };
    const { container } = render(<AutomationSuggestCard draft={draft} sessionId="sess-9" />);
    expect(container.textContent).toContain('每天 09:00');
    expect(container.textContent).toContain('要不要把这个巡检变成定时任务？');
    fireEvent.click(screen.getByRole('button', { name: /忽\s*略/ }));
    expect(container.textContent).not.toContain('要不要把这个巡检变成定时任务？');
    expect(localStorage.getItem('bianque_auto_suggest_dismissed')).toContain('sess-9');
  });
});

describe('SpecialistGroup 并行专家组', () => {
  const stepNode = (over: Partial<StepNodeVM['step']> = {}): StepNodeVM => ({
    step: {
      id: 1, agent_slug: 'platform/kylin', step_type: 'agent', status: 'running', error: '', report: '',
      parent_step_id: 0, seq: 1, depth: 1, started_at: '2026-12-02T10:00:00Z', finished_at: '', ...over,
    },
    running: true,
    observations: [{ type: 'tool-call', agent: 'platform/kylin', tool: 'probe_host', args: '{"host":"h"}' }],
  });

  it('成员格+组级执行过程折叠（观测条数）齐出', () => {
    const { container } = render(
      <SpecialistGroup title="并行专家（2）" steps={[stepNode(), stepNode({ id: 2, agent_slug: 'platform/ops' })]} observations={[
        { type: 'tool-call', agent: 'platform/kylin', tool: 'probe_host', args: '{"host":"h"}' },
        { type: 'tool-call', agent: 'platform/ops', tool: 'probe_host', args: '{"host":"h2"}' },
      ]} />,
    );
    expect(container.textContent).toContain('并行专家（2）');
    expect(container.textContent).toContain('platform/kylin');
    expect(container.textContent).toContain('执行过程（2）');
  });
});