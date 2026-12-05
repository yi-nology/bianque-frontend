// @vitest-environment jsdom
// 排队中气泡组件测试（批E1）：逐条位次/摘要渲染、「提前执行」promote 后回刷排队面、
// 「撤回」带 Popconfirm 二次确认、错误经 isErrorCode 机器码分派（CONFLICT 族=事实已变
// 温和提示 + 回刷；其余 error toast 兜底）且失败不阻塞列表（批740 ApiError 通道）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { ApiError } from '../../api/client';
import { useSessionStore } from '../../store/sessionStore';
import * as sessionsApi from '../../api/sessions';
import { QueueCard } from './QueueCard';
import type { QueueItemView } from '../../types/api';

vi.mock('../../api/sessions', () => ({
  listSessionQueue: vi.fn(),
  deleteQueueItem: vi.fn(),
  promoteQueueItem: vi.fn(),
  updateQueueItem: vi.fn(),
}));

const q1: QueueItemView = { input_id: 101, text: '检查 nginx 容器为何反复重启并给出修复建议', takeover: false, created_at: '2026-01-01T00:00:00Z' };
const q2: QueueItemView = { input_id: 102, text: '第二条排队消息', takeover: false, created_at: '2026-01-01T00:01:00Z' };

function mount(items: QueueItemView[] = [q1, q2]): void {
  // selectedId 与真实消费面对齐：loadQueue/promoteQueue 的切会话守卫以它为判据
  useSessionStore.setState({ selectedId: 's1', queueItems: items, queueLoading: false, queueError: false });
  render(
    <AntApp>
      <QueueCard sessionID="s1" />
    </AntApp>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  // 缺省回刷=空页（drain 完的语义）；各用例按需覆盖
  vi.mocked(sessionsApi.listSessionQueue).mockResolvedValue({ session_id: 's1', items: [] });
});

afterEach(cleanup);

describe('QueueCard', () => {
  it('空队列不渲染', () => {
    mount([]);
    expect(screen.queryByTestId('queue-card')).toBeNull();
  });

  it('逐条渲染位次与文本摘要（两行截断由 title 承载全文兜底）', () => {
    mount();
    expect(screen.getByTestId('queue-card')).toBeTruthy();
    expect(screen.getByText('#1')).toBeTruthy();
    expect(screen.getByText('#2')).toBeTruthy();
    expect(screen.getByText(/检查 nginx 容器为何反复重启/)).toBeTruthy();
    expect(screen.getByText(/本轮结束后自动依次执行/)).toBeTruthy();
  });

  it('提前执行：promote 调用后回刷排队面', async () => {
    mount();
    vi.mocked(sessionsApi.promoteQueueItem).mockResolvedValue({ session_id: 's1', status: 'running', degraded: false });
    vi.mocked(sessionsApi.listSessionQueue).mockResolvedValue({ session_id: 's1', items: [q2] });
    fireEvent.click(screen.getAllByText('提前执行')[0]);
    await waitFor(() => expect(sessionsApi.promoteQueueItem).toHaveBeenCalledWith('s1', 101));
    await waitFor(() => expect(sessionsApi.listSessionQueue).toHaveBeenCalledWith('s1')); // promote 成功回刷
    // 首条已消费：原文消失、剩余条目位次前移（q2 从 #2 变 #1）
    await waitFor(() => expect(screen.queryByText(/检查 nginx 容器为何反复重启/)).toBeNull());
    expect(screen.getByText('#1')).toBeTruthy();
    expect(screen.queryByText('#2')).toBeNull();
  });

  it('撤回带 Popconfirm：确认才删除，成功回刷条目消失', async () => {
    mount();
    vi.mocked(sessionsApi.deleteQueueItem).mockResolvedValue({ session_id: 's1', items: undefined as never });
    vi.mocked(sessionsApi.listSessionQueue).mockResolvedValue({ session_id: 's1', items: [q2] });
    fireEvent.click(screen.getAllByText('撤回')[0]);
    // 未确认前不删
    expect(sessionsApi.deleteQueueItem).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByText('确认撤回'));
    await waitFor(() => expect(sessionsApi.deleteQueueItem).toHaveBeenCalledWith('s1', 101));
    await waitFor(() => expect(sessionsApi.listSessionQueue).toHaveBeenCalledWith('s1')); // 撤回成功回刷
  });

  it('promote 撞 CONFLICT（已消费/已移除）：isErrorCode 分派温和提示并回刷', async () => {
    mount([q1]);
    vi.mocked(sessionsApi.promoteQueueItem).mockRejectedValue(
      new ApiError(4090, '条目不可执行（已消费/已移除，或会话不在编排中）', 'CONFLICT'),
    );
    fireEvent.click(screen.getByText('提前执行'));
    expect(await screen.findByText('该条目已不在排队中，队列已刷新')).toBeTruthy();
    await waitFor(() => expect(sessionsApi.listSessionQueue).toHaveBeenCalledWith('s1')); // 回刷对齐事实
  });

  it('promote 其它错误：error toast 兜底且列表不被阻塞', async () => {
    mount();
    vi.mocked(sessionsApi.promoteQueueItem).mockRejectedValue(new ApiError(500, '内网抖了'));
    // 失败即回刷（dispatchError 同步触发）——mock 须在点击前就位并返回全量条目
    vi.mocked(sessionsApi.listSessionQueue).mockResolvedValue({ session_id: 's1', items: [q1, q2] });
    fireEvent.click(screen.getAllByText('提前执行')[0]);
    expect(await screen.findByText('内网抖了')).toBeTruthy();
    await waitFor(() => expect(sessionsApi.listSessionQueue).toHaveBeenCalledWith('s1'));
    expect(screen.getByText('#1')).toBeTruthy();
    expect(screen.getByText('#2')).toBeTruthy();
  });

  it('只读分享态：无提前执行/撤回按钮', () => {
    useSessionStore.setState({ selectedId: 's1', queueItems: [q1], queueLoading: false, queueError: false });
    render(
      <AntApp>
        <QueueCard sessionID="s1" readonly />
      </AntApp>,
    );
    expect(screen.queryByText('提前执行')).toBeNull();
    expect(screen.queryByText('撤回')).toBeNull();
    expect(screen.queryByText('编辑')).toBeNull();
  });

  it('编辑：弹窗预填原文，保存只改文本（steer=false）并回刷', async () => {
    mount([q1]);
    vi.mocked(sessionsApi.updateQueueItem).mockResolvedValue({ session_id: 's1', items: [q1] });
    fireEvent.click(screen.getByText('编辑'));
    const ta = (await screen.findByPlaceholderText(/编辑后保存仅更新排队内容/)) as HTMLTextAreaElement;
    expect(ta.value).toBe(q1.text);
    fireEvent.change(ta, { target: { value: '  更新后的排队文本  ' } });
    fireEvent.click(screen.getByRole('button', { name: '保 存' }));
    await waitFor(() =>
      expect(sessionsApi.updateQueueItem).toHaveBeenCalledWith('s1', 101, '更新后的排队文本', false),
    );
    await waitFor(() => expect(sessionsApi.listSessionQueue).toHaveBeenCalledWith('s1'));
  });

  it('保存并引导：steer=true（服务端同一行接管 + ErrSteered 中止当前轮）', async () => {
    mount([q1]);
    vi.mocked(sessionsApi.updateQueueItem).mockResolvedValue({ session_id: 's1', items: [q1] });
    fireEvent.click(screen.getByText('编辑'));
    const ta = (await screen.findByPlaceholderText(/编辑后保存仅更新排队内容/)) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: '引导新文本' } });
    fireEvent.click(screen.getByRole('button', { name: '保存并引导' }));
    await waitFor(() =>
      expect(sessionsApi.updateQueueItem).toHaveBeenCalledWith('s1', 101, '引导新文本', true),
    );
  });

  it('编辑空内容：拦截不调后端（trim 后必填）', async () => {
    mount([q1]);
    fireEvent.click(screen.getByText('编辑'));
    const ta = await screen.findByPlaceholderText(/编辑后保存仅更新排队内容/);
    fireEvent.change(ta, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: '保 存' }));
    expect(await screen.findByText('内容不能为空')).toBeTruthy();
    expect(sessionsApi.updateQueueItem).not.toHaveBeenCalled();
  });
});
