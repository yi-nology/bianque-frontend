// AccessLogsView 对等用例（M2b 清单 §11 访问日志）：五要素行渲染（IP 双源差异标注）/
// 身份筛选回车即查 / 失败如实 toast（不伪装成「暂无记录」）。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../api/auth', async (orig) => ({
  ...(await orig<typeof import('../../api/auth')>()),
  listAccessLogs: vi.fn(async () => ({
    items: [
      {
        id: 1,
        ts: '2026-12-02T10:00:00+08:00',
        ip: '10.0.0.8',
        remote_ip: '10.0.0.9',
        identity: 'alice',
        role: 'admin',
        method: 'GET',
        path: '/api/v1/sessions',
        session_id: '',
        status: 200,
        latency_ms: 12,
        user_agent: 'test',
      },
    ],
    total: 1,
  })),
}));
vi.mock('../../store/authStore', () => ({
  useAuthStore: (sel: (s: { refresh: () => Promise<void> }) => unknown) => sel({ refresh: async () => {} }),
}));

import { listAccessLogs } from '../../api/auth';
import { AccessLogsView } from './AccessLogsView';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const renderPage = () =>
  render(
    <AntApp>
      <AccessLogsView />
    </AntApp>,
  );

describe('AccessLogsView（M2b 对等）', () => {
  it('五要素行渲染：IP 双源不同则并列标注，状态与耗时可见', async () => {
    renderPage();
    expect(await screen.findByText('/api/v1/sessions')).toBeTruthy();
    expect(screen.getByText('10.0.0.8 (10.0.0.9)')).toBeTruthy();
    expect(screen.getByText('200')).toBeTruthy();
    expect(screen.getByText('12ms')).toBeTruthy();
    expect(screen.getByText('GET')).toBeTruthy();
  });

  it('身份筛选回车即查（参数透传 identity + limit）', async () => {
    renderPage();
    await screen.findByText('/api/v1/sessions');
    const input = screen.getByPlaceholderText('按身份筛选（用户名 / anon:<id>）');
    fireEvent.change(input, { target: { value: 'alice' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', keyCode: 13 });
    await waitFor(() =>
      expect(listAccessLogs).toHaveBeenLastCalledWith(expect.objectContaining({ identity: 'alice', limit: 100 })),
    );
  });

  it('加载失败如实提示（toast），不静默伪装空表', async () => {
    vi.mocked(listAccessLogs).mockRejectedValueOnce(new Error('网关 502'));
    renderPage();
    expect(await screen.findByText(/网关 502/)).toBeTruthy();
  });
});