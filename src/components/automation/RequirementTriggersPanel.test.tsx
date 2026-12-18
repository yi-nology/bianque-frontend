// RequirementTriggersPanel 单测（LoopForge「LOOP 触发」对齐）：
// 列表渲染/只读权限/新建与编辑提交/立即扫描结果/删除/失败面。
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../api/requirementTriggers', () => ({
  listRequirementTriggers: vi.fn(),
  upsertRequirementTrigger: vi.fn(),
  runRequirementTriggerNow: vi.fn(),
  deleteRequirementTrigger: vi.fn(),
}));
vi.mock('../../api/chains', () => ({
  listChains: vi.fn(async () => ({
    chains: [
      { slug: 'wf/a', name: '工作流A', enabled: true },
      { slug: 'wf/off', name: '停用模板', enabled: false },
    ],
  })),
}));
vi.mock('../../api/teams', () => ({
  listTeams: vi.fn(async () => ({ items: [{ slug: 'team-a', name: 'A 队' }, { slug: 'team-b', name: 'B 队' }] })),
  myTeams: vi.fn(async () => ({ slugs: ['team-a'] })),
}));

import {
  deleteRequirementTrigger,
  listRequirementTriggers,
  runRequirementTriggerNow,
  upsertRequirementTrigger,
  type RequirementTriggerView,
} from '../../api/requirementTriggers';
import { useAuthStore } from '../../store/authStore';
import { RequirementTriggersPanel } from './RequirementTriggersPanel';

beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const row = (over: Partial<RequirementTriggerView> = {}): RequirementTriggerView => ({
  id: 1,
  team_id: '',
  enabled: true,
  cron_expr: '0 9 * * *',
  statuses: ['open'],
  chain_slug: 'wf/a',
  max_dispatch: 5,
  next_run_at: '2026-12-19T09:00:00+08:00',
  last_run_at: '',
  last_status: '',
  last_error: '',
  last_scanned: 0,
  last_dispatched: 0,
  updated_by: 'boss',
  created_at: '',
  updated_at: '',
  ...over,
});

const renderPage = () =>
  render(
    <AntApp>
      <RequirementTriggersPanel />
    </AntApp>,
  );

const setRole = (role: 'admin' | 'user' | 'anonymous', identity = 'tester') => {
  useAuthStore.setState({ role, identity });
};

describe('RequirementTriggersPanel（LoopForge LOOP 触发对齐）', () => {
  it('admin 列表：全局+团队配置、指标、cron 人话与上次结果', async () => {
    setRole('admin');
    vi.mocked(listRequirementTriggers).mockResolvedValue({
      items: [
        row({ id: 1 }),
        row({
          id: 2, team_id: 'team-a', enabled: false, cron_expr: '*/15 * * * *', statuses: ['open', 'in_progress'],
          chain_slug: '', max_dispatch: 3, last_run_at: '2026-12-18T10:00:00Z', last_status: 'partial',
          last_error: '#9 需求: 链模板已停用', last_scanned: 4, last_dispatched: 1,
        }),
      ],
    });
    renderPage();
    expect(await screen.findByText('全局配置')).toBeTruthy();
    expect(screen.getByText('团队 · team-a')).toBeTruthy();
    expect(screen.getByText('每天 09:00（0 9 * * *）')).toBeTruthy();
    expect(screen.getByText('每 15 分钟（*/15 * * * *）')).toBeTruthy();
    expect(screen.getByText('部分成功')).toBeTruthy();
    expect(screen.getByText('#9 需求: 链模板已停用')).toBeTruthy();
    // 指标：2 配置 / 1 启用 / 上次派发合计 1
    expect(screen.getByText('触发配置')).toBeTruthy();
    expect(screen.getAllByText('已启用').length).toBeGreaterThan(1);
    expect(screen.getByText('上次派发合计')).toBeTruthy();
  });

  it('普通用户：全局配置只读（立即扫描禁用、无编辑删除），本队配置可管理', async () => {
    setRole('user', 'alice');
    vi.mocked(listRequirementTriggers).mockResolvedValue({
      items: [row({ id: 1 }), row({ id: 2, team_id: 'team-a' })],
    });
    renderPage();
    expect(await screen.findByText('全局配置')).toBeTruthy();
    expect(screen.getByText('只读')).toBeTruthy();
    const scans = screen.getAllByRole('button', { name: /立即扫描/ });
    expect(scans.length).toBe(2);
    expect(scans[0].hasAttribute('disabled')).toBe(true);
    expect(scans[1].hasAttribute('disabled')).toBe(false);
    // 全局行无编辑/删除；本队行有编辑/删除
    expect(screen.getAllByRole('button', { name: /^编\s*辑$/ }).length).toBe(1);
    expect(screen.getAllByRole('button', { name: /^删\s*除$/ }).length).toBe(1);
  });

  it('admin 新建配置提交 upsert（缺省全局/每天 9 点/open/10 条）', async () => {
    setRole('admin');
    vi.mocked(listRequirementTriggers).mockResolvedValue({ items: [] });
    vi.mocked(upsertRequirementTrigger).mockResolvedValue(row({ id: 9 }));
    renderPage();
    expect(await screen.findByText('还没有需求自动派发触发')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: /新建触发配置/ })[0]);
    expect((await screen.findAllByText('新建触发配置')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }));
    await waitFor(() => expect(upsertRequirementTrigger).toHaveBeenCalledTimes(1));
    expect(vi.mocked(upsertRequirementTrigger).mock.calls[0][0]).toEqual({
      team_id: '', enabled: true, cron_expr: '0 9 * * *', statuses: ['open'], chain_slug: '', max_dispatch: 10,
    });
  });

  it('编辑：回填并提交团队配置更新', async () => {
    setRole('admin');
    vi.mocked(listRequirementTriggers).mockResolvedValue({
      items: [row({ id: 5, team_id: 'team-b', chain_slug: 'wf/a', max_dispatch: 4 })],
    });
    vi.mocked(upsertRequirementTrigger).mockResolvedValue(row({ id: 5, team_id: 'team-b', cron_expr: '*/30 * * * *' }));
    renderPage();
    await screen.findByText('团队 · team-b');
    fireEvent.click(screen.getByRole('button', { name: /^编\s*辑$/ }));
    expect(await screen.findByText(/编辑触发配置 · 团队 · team-b/)).toBeTruthy();
    const cron = screen.getByLabelText('触发排期（cron）') as HTMLInputElement;
    expect(cron.value).toBe('0 9 * * *');
    fireEvent.change(cron, { target: { value: '*/30 * * * *' } });
    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }));
    await waitFor(() => expect(upsertRequirementTrigger).toHaveBeenCalledTimes(1));
    expect(vi.mocked(upsertRequirementTrigger).mock.calls[0][0]).toMatchObject({
      team_id: 'team-b', enabled: true, cron_expr: '*/30 * * * *', statuses: ['open'], chain_slug: 'wf/a', max_dispatch: 4,
    });
  });

  it('立即扫描：展示扫描/派发明细', async () => {
    setRole('admin');
    vi.mocked(listRequirementTriggers).mockResolvedValue({ items: [row({ id: 1 })] });
    vi.mocked(runRequirementTriggerNow).mockResolvedValue({
      trigger: row({ id: 1 }),
      scanned: 3,
      dispatched: 1,
      skipped: 2,
      status: 'success',
      error: '',
      items: [{ requirement_id: 7, title: '磁盘告警', chain_slug: 'wf/a', session_id: 'sess-1' }],
    });
    renderPage();
    await screen.findByText('全局配置');
    fireEvent.click(screen.getByRole('button', { name: /立即扫描/ }));
    await waitFor(() => expect(runRequirementTriggerNow).toHaveBeenCalledWith(1));
    expect(await screen.findByText('立即扫描结果（全局配置）')).toBeTruthy();
    expect(screen.getByText(/扫描 3 条 · 派发 1 条 · 跳过 2 条/)).toBeTruthy();
    expect(screen.getByText(/需求 #7 磁盘告警/)).toBeTruthy();
    expect(screen.getByText('sess-1')).toBeTruthy();
  });

  it('删除：确认后调删除端点', async () => {
    setRole('admin');
    vi.mocked(listRequirementTriggers).mockResolvedValue({ items: [row({ id: 1 })] });
    vi.mocked(deleteRequirementTrigger).mockResolvedValue({});
    renderPage();
    await screen.findByText('全局配置');
    fireEvent.click(screen.getByRole('button', { name: /^删\s*除$/ }));
    expect((await screen.findAllByText(/删除触发配置「全局配置」？/)).length).toBeGreaterThan(0);
    const confirms = await screen.findAllByRole('button', { name: /^删\s*除$/ });
    fireEvent.click(confirms[confirms.length - 1]);
    await waitFor(() => expect(deleteRequirementTrigger).toHaveBeenCalledWith(1));
  });

  it('首载失败渲染 ErrorState（可重试）', async () => {
    setRole('admin');
    vi.mocked(listRequirementTriggers).mockRejectedValueOnce(new Error('网关 502'));
    renderPage();
    expect(await screen.findByText('触发配置加载失败')).toBeTruthy();
    expect(screen.getAllByText('网关 502').length).toBeGreaterThan(0);
  });
});
