// 工作台两 Tab 对等用例（M2b，G34 缺口补齐）：WorkspaceTab 远端树/产物区、
// ChangesTab 产物版本 diff/目标机改动 diff。API 全 mock。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../../api/artifacts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/artifacts')>();
  return { ...actual, listSessionArtifacts: vi.fn(), fetchArtifactContent: vi.fn() };
});
vi.mock('../../../api/workspace', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/workspace')>();
  return {
    ...actual,
    listWorkspaceFiles: vi.fn(),
    readWorkspaceFile: vi.fn(),
    listWorkspaceChanges: vi.fn(),
    readWorkspaceChange: vi.fn(),
  };
});

import { fetchArtifactContent, listSessionArtifacts } from '../../../api/artifacts';
import {
  listWorkspaceChanges, listWorkspaceFiles, readWorkspaceChange, readWorkspaceFile,
} from '../../../api/workspace';
import { WorkspaceTab } from './WorkspaceTab';
import { ChangesTab } from './ChangesTab';
import { useWorkbenchStore } from '../../../store/workbenchStore';

const entry = (over: Record<string, unknown>) => ({
  name: 'x', path: '/x', type: 'file', size: 0, mode: '-rw-r--r--', owner: 'root', group: 'root',
  modified_at: '2026-12-02 10:00', ...over,
});

const artifact = (over: Record<string, unknown> = {}) => ({
  artifact_id: 'a1', kind: 'script', title: 'fix.sh', latest_seq: 2, created_by: 'demo',
  created_at: '2026-12-02T10:00:00Z',
  versions: [
    { seq: 1, mime_type: 'text/plain', size: 4, reason: '', created_at: '' },
    { seq: 2, mime_type: 'text/plain', size: 4, reason: '', created_at: '' },
  ],
  ...over,
});

afterEach(() => cleanup());
beforeEach(() => {
  vi.clearAllMocks();
  // 子视图状态在 store 里：每个用例从远端树起（避免上个用例的 artifacts 视图泄漏）。
  useWorkbenchStore.setState({ workspaceView: 'remote' });
  vi.mocked(listWorkspaceFiles).mockResolvedValue({
    entries: [entry({ name: 'etc', path: '/etc', type: 'dir' }), entry({ name: 'app.log', path: '/var/log/app.log' })],
  } as never);
  vi.mocked(readWorkspaceFile).mockResolvedValue({ content: 'hello world', truncated: false, binary: false, mime: 'text/plain' } as never);
  vi.mocked(listSessionArtifacts).mockResolvedValue({ items: [] } as never);
  vi.mocked(listWorkspaceChanges).mockResolvedValue({ enabled: true, changes: [] } as never);
});

describe('WorkspaceTab 工作区', () => {
  it('远端树：根目录懒加载、点文件出预览（只读）', async () => {
    render(<AntApp><WorkspaceTab sessionId="s1" /></AntApp>);
    expect(await screen.findByText('app.log')).toBeTruthy();
    expect(screen.getByText('目标主机 · 只读')).toBeTruthy();
    fireEvent.click(screen.getByText('app.log'));
    await waitFor(() => expect(readWorkspaceFile).toHaveBeenCalledWith('s1', '/var/log/app.log'));
    expect(await screen.findByText('hello world')).toBeTruthy();
    expect(screen.getByText('/var/log/app.log')).toBeTruthy();
  });

  it('产物区：列表=标题/类型/版本数，选中后拉正文可复制下载', async () => {
    vi.mocked(listSessionArtifacts).mockResolvedValue({ items: [artifact()] } as never);
    vi.mocked(fetchArtifactContent).mockResolvedValue('echo hi');
    const { container } = render(<AntApp><WorkspaceTab sessionId="s1" /></AntApp>);
    fireEvent.click(screen.getByText('产物区'));
    await waitFor(() => expect(screen.getAllByText('fix.sh').length).toBeGreaterThan(0));
    expect(container.textContent).toContain('v2 · 2 版本');
    // 详情：默认最新版，正文文本预览 + 复制/下载入口。
    await waitFor(() => expect(fetchArtifactContent).toHaveBeenCalledWith('a1', 2));
    expect(await screen.findByText('echo hi')).toBeTruthy();
    expect(screen.getByLabelText('复制产物内容')).toBeTruthy();
    expect(screen.getByLabelText('下载产物')).toBeTruthy();
  });
});

describe('ChangesTab 改动', () => {
  it('产物版本：自动选最新 vs 上一版并渲染行级 diff', async () => {
    vi.mocked(listSessionArtifacts).mockResolvedValue({ items: [artifact()] } as never);
    vi.mocked(fetchArtifactContent).mockImplementation(async (_id: string, version?: number) =>
      (version === 1 ? 'a\nold line\n' : 'a\nnew line\n'),
    );
    const { container } = render(<AntApp><ChangesTab sessionId="s1" /></AntApp>);
    await waitFor(() => expect(fetchArtifactContent).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(container.querySelector('.changes-line-add')?.textContent).toContain('new line'));
    expect(container.querySelector('.changes-line-del')?.textContent).toContain('old line');
    expect(container.textContent).toContain('+1');
    expect(container.textContent).toContain('-1');
  });

  it('目标机改动：列归档、自动取改前+现读算 diff', async () => {
    vi.mocked(listWorkspaceChanges).mockResolvedValue({
      enabled: true,
      changes: [{ ref: 'r1', path: '/etc/nginx.conf', host: 'web-1', changed_at: 1, size: 9, truncated: false }],
    } as never);
    vi.mocked(readWorkspaceChange).mockResolvedValue({ content: 'worker 1;\n', truncated: false } as never);
    vi.mocked(readWorkspaceFile).mockResolvedValue({ content: 'worker 4;\n', truncated: false, binary: false, mime: 'text/plain' } as never);
    const { container } = render(<AntApp><ChangesTab sessionId="s1" /></AntApp>);
    fireEvent.click(screen.getByText('目标机改动'));
    await waitFor(() => expect(readWorkspaceChange).toHaveBeenCalledWith('s1', 'r1'));
    await waitFor(() => expect(readWorkspaceFile).toHaveBeenCalledWith('s1', '/etc/nginx.conf'));
    await waitFor(() => expect(container.querySelector('.changes-line-add')?.textContent).toContain('worker 4;'));
    expect(container.textContent).toContain('目标机改动差异');
  });

  it('无会话：显式空态（改动按会话维度组织）', () => {
    render(<AntApp><ChangesTab sessionId="" /></AntApp>);
    expect(screen.getByText(/未选择会话/)).toBeTruthy();
  });
});