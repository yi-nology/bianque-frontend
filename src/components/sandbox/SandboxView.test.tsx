// SandboxView 单测（LoopForge 沙箱管理对齐）：禁用态配置展示、活跃会话与自检/回收/销毁、
// 失败面 ErrorState、路由注册（adminOnly + 副标题）。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../api/sandbox', () => ({
  getSandboxStatus: vi.fn(),
  probeSandbox: vi.fn(),
  reapSandboxSessions: vi.fn(),
  destroySandboxSession: vi.fn(),
}));

import {
  destroySandboxSession,
  getSandboxStatus,
  probeSandbox,
  reapSandboxSessions,
  type SandboxStatusView,
} from '../../api/sandbox';
import { ROUTES, VIEW_SUBTITLES } from '../../routes';
import { SandboxView, fmtIdle, fmtTtl } from './SandboxView';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const disabledStatus = (): SandboxStatusView => ({
  enabled: false,
  backend: 'docker',
  image: '',
  work_dir: '',
  ttl_seconds: 3600,
  docker_endpoint: '',
  k8s_namespace: '',
  k8s_service_account: '',
  sessions: [],
});

const enabledStatus = (): SandboxStatusView => ({
  enabled: true,
  backend: 'docker',
  image: 'registry.local/bianque-sandbox:20261218',
  work_dir: '/workspace',
  ttl_seconds: 3600,
  docker_endpoint: 'unix:///var/run/docker.sock',
  k8s_namespace: '',
  k8s_service_account: '',
  sessions: [
    {
      run_key: 'sess-abc',
      session_id: 'sbx-001',
      created_at: '2026-12-18T04:00:00Z',
      last_used_at: '2026-12-18T04:10:00Z',
      idle_seconds: 45,
      expired: false,
    },
    {
      run_key: 'sess-old',
      session_id: 'sbx-002',
      created_at: '2026-12-18T01:00:00Z',
      last_used_at: '2026-12-18T01:00:00Z',
      idle_seconds: 7200,
      expired: true,
    },
  ],
});

const renderPage = () =>
  render(
    <AntApp>
      <SandboxView />
    </AntApp>,
  );

describe('SandboxView（LoopForge 沙箱管理对齐）', () => {
  it('禁用态：展示未启用原因与配置片段，自检/回收禁用', async () => {
    vi.mocked(getSandboxStatus).mockResolvedValue(disabledStatus());
    renderPage();
    expect(await screen.findByText('沙箱未启用（缺省关闭；执行面走既有路径，零行为变化）')).toBeTruthy();
    expect(screen.getAllByText('未启用').length).toBeGreaterThan(0);
    expect(screen.getAllByText('docker').length).toBeGreaterThan(0);
    expect(screen.getByText(/sandbox: enabled: true/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /运行自检/ }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: /回收闲置会话/ }).hasAttribute('disabled')).toBe(true);
  });

  it('启用态：指标/配置/会话表齐全，自检展示结果', async () => {
    vi.mocked(getSandboxStatus).mockResolvedValue(enabledStatus());
    vi.mocked(probeSandbox).mockResolvedValue({ ok: true, output: 'bianque-sandbox-ok', latency_ms: 12, error: '' });
    renderPage();
    expect(await screen.findByText('sbx-001')).toBeTruthy();
    expect(screen.getAllByText('已启用').length).toBeGreaterThan(0);
    expect(screen.getByText('活跃会话（2）')).toBeTruthy();
    expect(screen.getByText('registry.local/bianque-sandbox:20261218')).toBeTruthy();
    expect(screen.getByText('已过期')).toBeTruthy();
    expect(screen.getByText('活跃')).toBeTruthy();
    expect(screen.getAllByText('1h').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /运行自检/ }));
    await waitFor(() => expect(probeSandbox).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('自检通过（12ms）')).toBeTruthy();
    expect(screen.getByText('bianque-sandbox-ok')).toBeTruthy();
  });

  it('自检失败：展示错误文案', async () => {
    vi.mocked(getSandboxStatus).mockResolvedValue(enabledStatus());
    vi.mocked(probeSandbox).mockResolvedValue({ ok: false, output: '', latency_ms: 3, error: 'image not found' });
    renderPage();
    await screen.findByText('sbx-001');
    fireEvent.click(screen.getByRole('button', { name: /运行自检/ }));
    expect(await screen.findByText('自检失败')).toBeTruthy();
    expect(screen.getByText('image not found')).toBeTruthy();
  });

  it('回收闲置会中调 reap 并刷新状态', async () => {
    vi.mocked(getSandboxStatus).mockResolvedValue(enabledStatus());
    vi.mocked(reapSandboxSessions).mockResolvedValue({ reaped: 1 });
    renderPage();
    await screen.findByText('sbx-001');
    fireEvent.click(screen.getByRole('button', { name: /回收闲置会话/ }));
    await waitFor(() => expect(reapSandboxSessions).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(getSandboxStatus).toHaveBeenCalledTimes(2));
  });

  it('销毁会话：二次确认后调 destroy 端点', async () => {
    vi.mocked(getSandboxStatus).mockResolvedValue(enabledStatus());
    vi.mocked(destroySandboxSession).mockResolvedValue({});
    renderPage();
    await screen.findByText('sbx-001');
    // antd Button 会在两个中文之间插空格 ⇒ 用正则匹配。
    fireEvent.click(screen.getAllByRole('button', { name: /^销\s*毁$/ })[0]);
    // 行按钮与 Popconfirm 确认按钮同名 ⇒ 取最后一个=确认。
    const confirms = await screen.findAllByRole('button', { name: /^销\s*毁$/ });
    fireEvent.click(confirms[confirms.length - 1]);
    await waitFor(() => expect(destroySandboxSession).toHaveBeenCalledWith('sess-abc'));
  });

  it('首载失败渲染 ErrorState（可重试）', async () => {
    vi.mocked(getSandboxStatus).mockRejectedValueOnce(new Error('网关 502'));
    renderPage();
    expect(await screen.findByText('沙箱状态加载失败')).toBeTruthy();
    expect(screen.getAllByText('网关 502').length).toBeGreaterThan(0);
  });

  it('路由注册（adminOnly 管理段）+ 副标题 + 时长格式化', () => {
    const r = ROUTES.find((x) => x.key === 'sandbox');
    expect(r).toBeTruthy();
    expect(r && 'adminOnly' in r ? r.adminOnly : false).toBe(true);
    expect(VIEW_SUBTITLES.sandbox).toBeTruthy();
    expect(fmtTtl(3600)).toBe('1h');
    expect(fmtTtl(90)).toBe('2m');
    expect(fmtTtl(0)).toBe('—');
    expect(fmtIdle(45)).toBe('45s');
    expect(fmtIdle(7200)).toBe('2h');
    expect(fmtIdle(0)).toBe('刚刚');
  });
});
