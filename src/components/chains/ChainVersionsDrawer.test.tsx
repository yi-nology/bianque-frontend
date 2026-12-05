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
  publishChain: vi.fn(async () => ({ ...baseView, published_rev: 2, revisions: [
    { rev: 2, hash: 'b'.repeat(64), state: 'published', note: '二版', created_by: 'alice', created_at: '2026-12-02T10:00:00Z' },
    { rev: 1, hash: 'a'.repeat(64), state: 'archived', created_by: 'alice', created_at: '2026-12-02T09:00:00Z' },
  ] })),
  rollbackChain: vi.fn(async () => baseView),
}));

import { getChainVersions, publishChain } from '../../api/chains';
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

  it('漂移告警显形', async () => {
    vi.mocked(getChainVersions).mockResolvedValueOnce({ ...baseView, drifted: true, live_hash: 'c'.repeat(64) });
    renderDrawer();
    expect(await screen.findByText(/线上运行内容与已发布修订不一致/)).toBeTruthy();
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
