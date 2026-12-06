// ChainVersionsDrawer 单测（M4-B）：修订清单渲染/发布调用/漂移告警。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

const baseView = {
  chain_id: 'c1',
  published_rev: 1,
  live_hash: 'a'.repeat(64),
  published_hash: 'a'.repeat(64),
  drifted: false,
  revisions: [
    { rev: 2, hash: 'b'.repeat(64), state: 'draft', note: '二版', created_by: 'alice', created_at: '2026-12-02T10:00:00Z', spec_yaml: 'version: 2\nnodes:\n  - id: n1\n' },
    { rev: 1, hash: 'a'.repeat(64), state: 'published', created_by: 'alice', created_at: '2026-12-02T09:00:00Z', spec_yaml: 'version: 1\nnodes:\n  - id: n1\n' },
  ],
};

vi.mock('../../api/chains', () => ({
  getChainVersions: vi.fn(async () => baseView),
  getChain: vi.fn(async () => ({ spec_yaml: 'version: 3\nslug: demo\nnodes:\n  - id: n1\n    type: agent\n    title: 线上改过\nedges: []\n' })),
  publishChain: vi.fn(async () => ({ ...baseView, published_rev: 2, revisions: [
    { rev: 2, hash: 'b'.repeat(64), state: 'published', note: '二版', created_by: 'alice', created_at: '2026-12-02T10:00:00Z' },
    { rev: 1, hash: 'a'.repeat(64), state: 'archived', created_by: 'alice', created_at: '2026-12-02T09:00:00Z' },
  ] })),
  rollbackChain: vi.fn(async () => baseView),
}));

import { getChain, getChainVersions, publishChain } from '../../api/chains';
import { ChainVersionsDrawer } from './ChainVersionsDrawer';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const renderDrawer = () =>
  render(
    <AntApp>
      <ChainVersionsDrawer chainID="c1" open onClose={() => {}} />
    </AntApp>,
  );

describe('ChainVersionsDrawer（M4-B）', () => {
  it('修订清单渲染：草稿可发布、已发布标记当前、说明与创建人可见', async () => {
    renderDrawer();
    expect(await screen.findByText('r2')).toBeTruthy();
    expect(screen.getByText('草稿')).toBeTruthy();
    expect(screen.getByText('已发布')).toBeTruthy();
    expect(screen.getByText('二版')).toBeTruthy();
    expect(screen.getByText('当前发布')).toBeTruthy();
    expect(screen.getByText(/当前发布：r1/)).toBeTruthy();
  });

  it('发布草稿：确认后调 publishChain(chainID, rev) 并刷新为发布态', async () => {
    renderDrawer();
    await screen.findByText('r2');
    fireEvent.click(screen.getByRole('button', { name: /^发\s*布$/ }));
    const confirm = await screen.findAllByRole('button', { name: /^发\s*布$/ });
    fireEvent.click(confirm[confirm.length - 1]);
    await waitFor(() => expect(publishChain).toHaveBeenCalledWith('c1', 2));
    expect(await screen.findByText(/已发布修订 r2/)).toBeTruthy();
  });

  it('漂移告警显形，并给出线上↔已发布的结构摘要与逐行差异', async () => {
    const pub = 'version: 3\nslug: demo\nnodes:\n  - id: n1\n    type: agent\n    title: 旧标题\nedges: []\n';
    vi.mocked(getChainVersions).mockResolvedValueOnce({
      ...baseView,
      drifted: true,
      live_hash: 'c'.repeat(64),
      revisions: baseView.revisions.map((r) => ({ ...r, spec_yaml: pub })),
    });
    renderDrawer();
    expect(await screen.findByText(/线上运行内容与已发布修订不一致/)).toBeTruthy();
    const diff = await screen.findByTestId('drift-diff');
    expect(diff.textContent).toContain('线上 ↔ 已发布逐行差异');
    expect(vi.mocked(getChain)).toHaveBeenCalledWith('c1');
  });
});
describe('ChainVersionsDrawer 版本 diff（#9）', () => {
  it('默认对比已发布 r1 ↔ 最新 r2：渲染逐行增删与统计', async () => {
    renderDrawer();
    await screen.findByText('r2');
    const pre = await screen.findByTestId('revision-diff');
    expect(pre.textContent).toContain('− version: 1');
    expect(pre.textContent).toContain('+ version: 2');
    expect(screen.getByText('+1')).toBeTruthy();
    expect(screen.getByText('−1')).toBeTruthy();
  });

  it('两修订 spec 相同时显示「内容一致」而非空 diff', async () => {
    vi.mocked(getChainVersions).mockResolvedValueOnce({
      ...baseView,
      revisions: baseView.revisions.map((r) => ({ ...r, spec_yaml: 'same: 1\n' })),
    });
    renderDrawer();
    expect(await screen.findByText('两个修订内容一致')).toBeTruthy();
  });
});

describe('ChainVersionsDrawer 图结构摘要（#9）', () => {
  const v3 = (title: string, extraNode: boolean) => `version: 3
slug: demo
nodes:
  - id: n1
    type: agent
    title: ${title}
${extraNode ? '  - id: n2\n    type: tool\n    title: 补采\n' : ''}edges:
${extraNode ? '  - from: n1\n    to: n2\n' : '  []\n'}`;

  it('节点增/改与连线增显示语义摘要（不必逐行读 YAML）', async () => {
    vi.mocked(getChainVersions).mockResolvedValueOnce({
      ...baseView,
      revisions: [
        { rev: 2, hash: 'b'.repeat(64), state: 'draft', note: '二版', created_by: 'alice', created_at: '2026-12-02T10:00:00Z', spec_yaml: v3('采集（改）', true) },
        { rev: 1, hash: 'a'.repeat(64), state: 'published', created_by: 'alice', created_at: '2026-12-02T09:00:00Z', spec_yaml: v3('采集', false) },
      ],
    });
    renderDrawer();
    const sum = await screen.findByTestId('spec-diff-summary');
    expect(sum.textContent).toContain('节点 +1');
    expect(sum.textContent).toContain('节点 ~1');
    expect(sum.textContent).toContain('连线 +1');
  });

  it('两版图结构一致时写「无增删改」', async () => {
    vi.mocked(getChainVersions).mockResolvedValueOnce({
      ...baseView,
      revisions: baseView.revisions.map((r) => ({ ...r, spec_yaml: v3('采集', false) })),
    });
    renderDrawer();
    expect(await screen.findByText('图结构无增删改')).toBeTruthy();
  });
});
