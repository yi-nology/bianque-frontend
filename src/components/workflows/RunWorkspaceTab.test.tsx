// RunWorkspaceTab 单测：目标机改动 diff / 归档关闭提示 / 文件浏览（目录进入+文件预览）/ 失败态。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../api/workspace', () => ({
  listWorkspaceChanges: vi.fn(),
  readWorkspaceChange: vi.fn(),
  listWorkspaceFiles: vi.fn(),
  readWorkspaceFile: vi.fn(),
}));

import {
  listWorkspaceChanges,
  listWorkspaceFiles,
  readWorkspaceChange,
  readWorkspaceFile,
} from '../../api/workspace';
import { RunWorkspaceTab } from './RunWorkspaceTab';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const entry = (over: Record<string, unknown> = {}) => ({
  name: 'app.log', path: '/app.log', type: 'file', size: 512, mode: '-rw-r--r--',
  owner: 'root', group: 'root', modified_at: '2026-12-18 09:00', hidden: false, ...over,
});

describe('RunWorkspaceTab', () => {
  it('目标机改动：列表+默认选中首条并算 diff', async () => {
    vi.mocked(listWorkspaceChanges).mockResolvedValue({
      enabled: true,
      changes: [{ ref: 'r1', path: '/etc/nginx/nginx.conf', host: '10.0.0.2', changed_at: 1766000000, size: 2048, truncated: false }],
    });
    vi.mocked(readWorkspaceChange).mockResolvedValue({
      ref: 'r1', path: '/etc/nginx/nginx.conf', content: 'old line\nsame\n', truncated: false,
    });
    vi.mocked(readWorkspaceFile).mockResolvedValue({
      path: '/etc/nginx/nginx.conf', content: 'new line\nsame\n', truncated: false, binary: false, size: 18, mime: 'text/plain',
    });
    render(<RunWorkspaceTab sessionId="s1" />);
    expect(await screen.findByText('/etc/nginx/nginx.conf')).toBeTruthy();
    await waitFor(() => expect(readWorkspaceChange).toHaveBeenCalledWith('s1', 'r1'));
    expect(readWorkspaceFile).toHaveBeenCalledWith('s1', '/etc/nginx/nginx.conf');
    expect(await screen.findByText('old line')).toBeTruthy();
    expect(screen.getByText('new line')).toBeTruthy();
    expect(screen.getByText('+1')).toBeTruthy();
    expect(screen.getByText('-1')).toBeTruthy();
  });

  it('归档未开启时展示说明', async () => {
    vi.mocked(listWorkspaceChanges).mockResolvedValue({ enabled: false, changes: [] });
    render(<RunWorkspaceTab sessionId="s1" />);
    expect(await screen.findByText('目标机改动归档未开启')).toBeTruthy();
  });

  it('目标机改动加载失败展示错误', async () => {
    vi.mocked(listWorkspaceChanges).mockRejectedValueOnce(new Error('无权访问目标主机'));
    render(<RunWorkspaceTab sessionId="s1" />);
    expect(await screen.findByText('无权访问目标主机')).toBeTruthy();
  });

  it('文件浏览：列根目录→进入子目录→预览文件', async () => {
    vi.mocked(listWorkspaceChanges).mockResolvedValue({ enabled: true, changes: [] });
    vi.mocked(listWorkspaceFiles).mockImplementation(async (_sid: string, path?: string) => {
      if (path === '/etc') {
        return {
          path: '/etc', host: 'h1', note: '',
          entries: [entry({ name: 'nginx.conf', path: '/etc/nginx.conf', type: 'file', size: 20 })],
        };
      }
      return {
        path: '/', host: 'h1', note: '',
        entries: [
          entry({ name: 'etc', path: '/etc', type: 'dir', size: 0 }),
          entry({ name: 'app.log', path: '/app.log', type: 'file', size: 512 }),
        ],
      };
    });
    vi.mocked(readWorkspaceFile).mockResolvedValue({
      path: '/etc/nginx.conf', content: 'server { listen 80; }', truncated: false, binary: false, size: 21, mime: 'text/plain',
    });
    render(<RunWorkspaceTab sessionId="s1" />);
    await screen.findByText('目标机改动');
    fireEvent.click(screen.getByText('文件浏览'));
    expect(await screen.findByText('etc')).toBeTruthy();
    expect(screen.getByText('app.log')).toBeTruthy();
    expect(listWorkspaceFiles).toHaveBeenCalledWith('s1', '/');

    fireEvent.click(screen.getByText('etc'));
    expect(await screen.findByText('nginx.conf')).toBeTruthy();
    await waitFor(() => expect(listWorkspaceFiles).toHaveBeenCalledWith('s1', '/etc'));
    expect(screen.getByText('/etc')).toBeTruthy();

    fireEvent.click(screen.getByText('nginx.conf'));
    await waitFor(() => expect(readWorkspaceFile).toHaveBeenCalledWith('s1', '/etc/nginx.conf'));
    expect(await screen.findByText('文件预览 · /etc/nginx.conf')).toBeTruthy();
    expect(await screen.findByText('server { listen 80; }')).toBeTruthy();
  });
});
