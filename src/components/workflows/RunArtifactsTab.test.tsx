// RunArtifactsTab 单测：产物列表/版本预览/下载/空态/失败态。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../api/artifacts', () => ({
  listSessionArtifacts: vi.fn(),
  fetchArtifactContent: vi.fn(),
  downloadArtifact: vi.fn(),
  humanSize: (n: number) => `${n}B`,
}));

import { downloadArtifact, fetchArtifactContent, listSessionArtifacts } from '../../api/artifacts';
import { RunArtifactsTab } from './RunArtifactsTab';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const renderTab = () =>
  render(
    <AntApp>
      <RunArtifactsTab sessionId="s1" />
    </AntApp>,
  );

const item = {
  artifact_id: 'a1',
  kind: 'report',
  title: '诊断报告',
  latest_seq: 2,
  created_by: 'alice',
  created_at: '2026-12-18T10:00:00Z',
  versions: [
    { seq: 1, mime_type: 'text/markdown', size: 100, reason: 'export', created_at: '2026-12-18T09:00:00Z' },
    { seq: 2, mime_type: 'text/markdown', size: 2048, reason: 'manual', created_at: '2026-12-18T10:00:00Z' },
  ],
};

describe('RunArtifactsTab', () => {
  it('列表展示产物与版本/大小；预览取最新版本内容；下载调 artifact 端点', async () => {
    vi.mocked(listSessionArtifacts).mockResolvedValue({ items: [item] });
    vi.mocked(fetchArtifactContent).mockResolvedValue('# 报告内容');
    vi.mocked(downloadArtifact).mockResolvedValue();
    renderTab();
    expect(await screen.findByText('诊断报告')).toBeTruthy();
    expect(screen.getByText('report')).toBeTruthy();
    expect(screen.getByText('v2（2 版）')).toBeTruthy();
    expect(screen.getByText('2048B')).toBeTruthy();
    expect(screen.getByText('alice')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^预\s*览$/ }));
    await waitFor(() => expect(fetchArtifactContent).toHaveBeenCalledWith('a1', 2));
    expect(await screen.findByText('产物预览 · 诊断报告 · v2')).toBeTruthy();
    expect(await screen.findByText('# 报告内容')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^下\s*载$/ }));
    await waitFor(() => expect(downloadArtifact).toHaveBeenCalledWith('a1', '诊断报告', undefined));
  });

  it('空清单显示空态说明', async () => {
    vi.mocked(listSessionArtifacts).mockResolvedValue({ items: [] });
    renderTab();
    expect(await screen.findByText('本运行暂无产物')).toBeTruthy();
  });

  it('加载失败显示错误提示', async () => {
    vi.mocked(listSessionArtifacts).mockRejectedValueOnce(new Error('网关 502'));
    renderTab();
    expect(await screen.findByText('网关 502')).toBeTruthy();
  });
});
