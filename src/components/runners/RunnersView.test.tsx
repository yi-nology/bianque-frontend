// RunnersView 单测（M3-A）：名册渲染（在线态/类型/负载）、登记一次性令牌、开关改配置、
// 失败面 ErrorState。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../api/runners', () => ({
  listRunners: vi.fn(async () => ({
    items: [
      { runner_id: 1, name: 'runner-43-a', kind: 'platform', online: true, load_running: 2, concurrency_limit: 4, auto_assign: true, enabled: true, last_seen_at: new Date().toISOString(), created_at: '', updated_at: '' },
      { runner_id: 2, name: 'runner-project', kind: 'project', team_id: 't1', online: false, load_running: 0, concurrency_limit: 0, auto_assign: false, enabled: true, created_at: '', updated_at: '' },
    ],
  })),
  createRunner: vi.fn(async () => ({
    runner: { runner_id: 9, name: 'runner-new', kind: 'platform', online: false, load_running: 0, concurrency_limit: 0, auto_assign: true, enabled: true, created_at: '', updated_at: '' },
    token: 'tok-once-abc',
  })),
  updateRunner: vi.fn(async () => ({
    runner_id: 1, name: 'runner-43-a', kind: 'platform', online: true, load_running: 2, concurrency_limit: 4, auto_assign: false, enabled: true, created_at: '', updated_at: '',
  })),
  deleteRunner: vi.fn(async () => ({})),
}));

import { listRunners, createRunner, updateRunner } from '../../api/runners';
import { RunnersView } from './RunnersView';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const renderPage = () =>
  render(
    <AntApp>
      <RunnersView />
    </AntApp>,
  );

describe('RunnersView（M3-A）', () => {
  it('名册渲染：在线/离线、类型、负载与并发上限', async () => {
    renderPage();
    expect(await screen.findByText('runner-43-a')).toBeTruthy();
    // 「在线」同时是列头文案 ⇒ 按行内 badge 文本断言（存在即可）
    expect(screen.getAllByText('在线').length).toBeGreaterThan(0);
    expect(screen.getAllByText('离线').length).toBeGreaterThan(0);
    expect(screen.getAllByText('平台托管').length).toBeGreaterThan(0);
    expect(screen.getAllByText('项目共享').length).toBeGreaterThan(0);
    // 机队汇总（0.10.0）：1 在线 / 2 台，负载 2/∞（有空闲上限机器即显示 ∞）
    expect(screen.getByText('在线机器')).toBeTruthy();
    expect(screen.getByText('1/2')).toBeTruthy();
    expect(screen.getByText('2/∞')).toBeTruthy();
    expect(screen.getByText('2/4')).toBeTruthy();
    expect(screen.getByText('0/∞')).toBeTruthy();
  });

  it('登记成功后一次性令牌弹窗展示（仅此一次）', async () => {
    renderPage();
    await screen.findByText('runner-43-a');
    fireEvent.click(screen.getByRole('button', { name: '登记执行机器' }));
    await screen.findByLabelText('机器名');
    fireEvent.change(screen.getByLabelText('机器名'), { target: { value: 'runner-new' } });
    fireEvent.click(await screen.findByRole('button', { name: /^登\s*记$/ }));
    await waitFor(() => expect(createRunner).toHaveBeenCalledTimes(1));
    expect(vi.mocked(createRunner).mock.calls[0][0]).toMatchObject({ name: 'runner-new', kind: 'platform', concurrency_limit: 0, auto_assign: true });
    expect(await screen.findByText('机器令牌（仅显示一次）')).toBeTruthy();
    expect(screen.getByText('tok-once-abc')).toBeTruthy();
  });

  it('自动分配开关直接落 update 端点', async () => {
    renderPage();
    await screen.findByText('runner-43-a');
    const switches = screen.getAllByRole('switch');
    fireEvent.click(switches[0]); // 第一行第一枚=自动分配（true→false）
    await waitFor(() => expect(updateRunner).toHaveBeenCalledWith({ runner_id: 1, auto_assign: false }));
  });

  it('首载失败渲染 ErrorState（可重试）', async () => {
    vi.mocked(listRunners).mockRejectedValueOnce(new Error('网关 502'));
    renderPage();
    expect(await screen.findByText('执行机器加载失败')).toBeTruthy();
    expect(screen.getAllByText('网关 502').length).toBeGreaterThan(0);
  });

  it('搜索过滤机器，无匹配时给空态', async () => {
    renderPage();
    await screen.findByText('runner-43-a');
    fireEvent.change(screen.getByPlaceholderText('搜索名称/属主/团队'), { target: { value: 'project' } });
    await waitFor(() => expect(screen.queryByText('runner-43-a')).toBeNull());
    expect(screen.getByText('runner-project')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('搜索名称/属主/团队'), { target: { value: '不存在xyz' } });
    expect(await screen.findByText('无匹配执行机器')).toBeTruthy();
  });

  it('卡内改并发上限直接落 update 端点', async () => {
    renderPage();
    await screen.findByText('runner-43-a');
    const num = screen.getByLabelText('并发上限 runner-43-a') as HTMLInputElement;
    fireEvent.change(num, { target: { value: '6' } });
    fireEvent.blur(num);
    await waitFor(() => expect(updateRunner).toHaveBeenCalledWith({ runner_id: 1, concurrency_limit: 6 }));
  });
});