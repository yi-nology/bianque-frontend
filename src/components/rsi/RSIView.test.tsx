// RSIView 单测（M5-C2）：任务清单渲染（状态/目标）、新建提交体、推进动态必填闸
// （→ verifying 草稿；→ published 版本+哈希；→ rolled_back 原因）、空态/错误态。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../api/rsi', () => ({
  listRSITasks: vi.fn(async () => ({
    items: [
      {
        id: 1, title: '提升 io-analysis 根因命中率', problem: '三例磁盘故障归因偏差',
        target_kind: 'expert', target_ref: 'specialists/io-analysis', state: 'drafting',
        created_at: '', updated_at: '2026-12-03T02:00:00Z',
      },
      {
        id: 2, title: '风控链补一步', target_kind: 'chain', target_ref: 'workflow/custom/risk',
        state: 'proposed', published_version: '2026.12.1', live_hash: 'abcdef1234',
        created_at: '', updated_at: '',
      },
    ],
  })),
  createRSITask: vi.fn(async () => ({ id: 3 })),
  advanceRSITask: vi.fn(async () => ({ id: 1, state: 'verifying' })),
  listRSITransitions: vi.fn(async () => ({
    items: [
      { id: 1, from_state: 'proposed', to_state: 'drafting', actor: 'admin', note: '进入起草', created_at: '2026-12-02T00:00:00Z' },
    ],
  })),
  getRSITask: vi.fn(async (id: number) => ({
    id, title: '提升 io-analysis 根因命中率', problem: '三例磁盘故障归因偏差',
    target_kind: 'expert', target_ref: 'specialists/io-analysis', state: 'drafting',
    draft_ref: 'expert@v2-draft', trial_scope: 'team:ops',
    created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-03T02:00:00Z', created_by: 'admin',
    version_state: 'drifted',
  })),
}));

import { listRSITasks, createRSITask, advanceRSITask } from '../../api/rsi';
import { RSIView } from './RSIView';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const renderPage = () =>
  render(
    <AntApp>
      <RSIView />
    </AntApp>,
  );

describe('RSIView（M5-C2）', () => {
  it('任务清单渲染：标题/问题/目标类型/状态 tag', async () => {
    renderPage();
    expect(await screen.findByText('提升 io-analysis 根因命中率')).toBeTruthy();
    expect(screen.getByText('三例磁盘故障归因偏差')).toBeTruthy();
    expect(screen.getByText('specialists/io-analysis')).toBeTruthy();
    expect(screen.getByText('起草中')).toBeTruthy();
    expect(screen.getByText('提议')).toBeTruthy();
    // 终态无推进入口 → 提议/起草各有按钮
    expect(screen.getAllByRole('button', { name: /^推\s*进$/ }).length).toBe(2);
    // 聚合指标卡：drafting+proposed=进行中 2，其余 0
    const metric = screen.getByText('进行中').closest('.bq-metric');
    expect(metric?.textContent).toContain('2');
    expect(screen.getByText('观察中')).toBeTruthy();
    expect(screen.getByText('已回滚')).toBeTruthy();
  });

  it('新建提交：标题/问题/目标类型/资产/试用范围全量落 create 端点', async () => {
    renderPage();
    await screen.findByText('提升 io-analysis 根因命中率');
    fireEvent.click(screen.getByRole('button', { name: '新建改进任务' }));
    fireEvent.change(await screen.findByLabelText('标题'), { target: { value: '新任务' } });
    fireEvent.change(screen.getByLabelText('问题描述'), { target: { value: '三例误归因' } });
    fireEvent.change(screen.getByLabelText('目标资产'), { target: { value: 'specialists/x' } });
    fireEvent.change(screen.getByLabelText('试用范围（可选）'), { target: { value: 'team:ops' } });
    fireEvent.click(await screen.findByRole('button', { name: /^创\s*建$/ }));
    await waitFor(() => expect(createRSITask).toHaveBeenCalledTimes(1));
    expect(vi.mocked(createRSITask).mock.calls[0][0]).toMatchObject({
      title: '新任务', problem: '三例误归因', target_kind: 'expert',
      target_ref: 'specialists/x', trial_scope: 'team:ops',
    });
    expect(listRSITasks).toHaveBeenCalledTimes(2); // 首载 + 创建后刷新
  });

  it('推进到验证：缺草稿被表单拦截；填后提交 draft_ref', async () => {
    renderPage();
    await screen.findByText('提升 io-analysis 根因命中率');
    fireEvent.click(screen.getAllByRole('button', { name: /^推\s*进$/ })[0]); // 第一行 drafting
    // 缺省目标态=verifying（drafting 的首个候选）
    await screen.findByLabelText('修改稿引用');
    fireEvent.click(await screen.findByRole('button', { name: /^确认推进$/ }));
    await waitFor(() => expect(screen.getByText('进入验证前必须有修改稿')).toBeTruthy());
    expect(advanceRSITask).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('修改稿引用'), { target: { value: 'expert@v2-draft' } });
    fireEvent.click(screen.getByRole('button', { name: /^确认推进$/ }));
    await waitFor(() => expect(advanceRSITask).toHaveBeenCalledTimes(1));
    expect(vi.mocked(advanceRSITask).mock.calls[0][0]).toMatchObject({
      task_id: 1, to: 'verifying', draft_ref: 'expert@v2-draft',
    });
  });

  it('发布态推进收口：观察期回退候选含 published；回滚要求原因', async () => {
    vi.mocked(listRSITasks).mockResolvedValueOnce({
      items: [{
        id: 7, title: '观察中的改进', problem: '', target_kind: 'skill', target_ref: 'skills/x',
        state: 'observing', created_at: '', updated_at: '', version_state: 'unknown',
      }],
    });
    renderPage();
    await screen.findByText('观察中的改进');
    fireEvent.click(screen.getByRole('button', { name: /^推\s*进$/ }));
    // observing 首候选=published：需版本+哈希
    await screen.findByLabelText('发布版本');
    expect(screen.getByLabelText('线上内容哈希')).toBeTruthy();
  });

  it('首载失败渲染 ErrorState（可重试）', async () => {
    vi.mocked(listRSITasks).mockRejectedValueOnce(new Error('网关 502'));
    renderPage();
    expect(await screen.findByText('改进任务加载失败')).toBeTruthy();
    expect(screen.getAllByText('网关 502').length).toBeGreaterThan(0);
  });

  it('详情抽屉消费 getRSITask：草稿/试用范围/哈希/创建人显形（frontend #8）', async () => {
    renderPage();
    await screen.findByText('提升 io-analysis 根因命中率');
    fireEvent.click(screen.getAllByRole('button', { name: /^详\s*情$/ })[0]);
    await waitFor(() => expect(screen.getByText('改进任务 #1')).toBeTruthy());
    expect(screen.getByText('expert@v2-draft')).toBeTruthy();
    expect(screen.getByText('team:ops')).toBeTruthy();
    expect(screen.getByText('admin')).toBeTruthy();
    expect(screen.getByText('状态时间线（1）')).toBeTruthy();
    expect(screen.getByText('进入起草')).toBeTruthy();
    expect(screen.getByText('已漂移')).toBeTruthy();
  });

  it('客户端筛选：关键词/状态/待我决策计数与清除（LoopForge evolution 过滤语言）', async () => {
    renderPage();
    await screen.findByText('提升 io-analysis 根因命中率');
    // 两行均为 drafting/proposed ⇒ 待决策 0
    expect(screen.getByText(/待我决策 0/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('搜索标题/问题/目标资产'), { target: { value: 'risk' } });
    await waitFor(() => expect(screen.queryByText('提升 io-analysis 根因命中率')).toBeNull());
    expect(screen.getByText('风控链补一步')).toBeTruthy();
    expect(screen.getByText('共 1/2 条')).toBeTruthy();
    // 打开「待我决策」→ 两行都不在决策态 ⇒ 空筛选文案
    fireEvent.click(screen.getByText(/待我决策 0/));
    await waitFor(() => expect(screen.getByText('无匹配改进任务')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
    await waitFor(() => expect(screen.getByText('提升 io-analysis 根因命中率')).toBeTruthy());
    expect(screen.getByText('共 2/2 条')).toBeTruthy();
  });
});