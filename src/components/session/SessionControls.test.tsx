// 会话控制面对等用例（M2b，G34 缺口补齐）：QueueControl 排队徽标/抽屉、
// SessionTuners 思考档位与模型档案、GoalControl 目标标签。API 全 mock。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../api/sessions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/sessions')>();
  return {
    ...actual,
    listSessionQueue: vi.fn(),
    promoteQueueItem: vi.fn(),
    deleteQueueItem: vi.fn(),
    updateQueueItem: vi.fn(),
    listModels: vi.fn(),
    setSessionThinking: vi.fn(),
    setSessionModel: vi.fn(),
    setSessionGoal: vi.fn(),
    cancelSessionGoal: vi.fn(),
  };
});

import {
  deleteQueueItem, listModels, listSessionQueue, promoteQueueItem, setSessionModel, setSessionThinking,
  updateQueueItem,
} from '../../api/sessions';
import { QueueControl, GoalControl, SessionTuners } from './SessionControls';
import { useSessionStore } from '../../store/sessionStore';

const session = (over: Record<string, unknown> = {}) =>
  ({
    session_id: 's1', case_id: 'c1', status: 'running', title: 't', host: 'h1', cluster: '',
    thinking: 'auto', model_profile: '', goal_status: '', goal_iteration: 0, goal_next_action: '',
    ...over,
  }) as never;

afterEach(() => cleanup());
beforeEach(() => {
  vi.clearAllMocks();
  useSessionStore.setState({ events: [] });
  vi.mocked(listSessionQueue).mockResolvedValue({ session_id: 's1', items: [] });
  vi.mocked(listModels).mockResolvedValue({ items: [], anon_locked: false });
});

describe('QueueControl 排队面', () => {
  it('徽标=事件派生排队数；抽屉列条目并可立即执行', async () => {
    useSessionStore.setState({
      events: [
        { id: 1, type: 'user_input', level: 'info', session_id: 's1', payload: { text: '补充一', queued: true }, occurred_at: '2026-12-02T10:00:00Z' },
        { id: 2, type: 'user_input', level: 'info', session_id: 's1', payload: { text: '补充二', queued: true }, occurred_at: '2026-12-02T10:00:01Z' },
      ] as never,
    });
    vi.mocked(listSessionQueue).mockResolvedValue({
      session_id: 's1',
      items: [
        { input_id: 11, text: '补充一', takeover: false, created_at: '2026-12-02T10:00:00Z' },
        { input_id: 12, text: '补充二', takeover: true, created_at: '2026-12-02T10:00:01Z' },
      ],
    });
    vi.mocked(promoteQueueItem).mockResolvedValue({ session_id: 's1', degraded: false } as never);
    const { container } = render(<AntApp><QueueControl sessionID="s1" /></AntApp>);
    // 徽标数=2（pendingQueueCount 单源）
    await waitFor(() => expect(container.querySelector('.ant-badge-count')?.textContent).toBe('2'));
    fireEvent.click(screen.getByRole('button', { name: /队\s*列/ }));
    expect(await screen.findByText(/1\. 补充一/)).toBeTruthy();
    expect(screen.getByText(/接管输入/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: /立即执行/ })[0]);
    await waitFor(() => expect(promoteQueueItem).toHaveBeenCalledWith('s1', 11));
    expect(deleteQueueItem).not.toHaveBeenCalled();
  });

  it('编辑抽屉条目：保存只改文本（steer=false）', async () => {
    vi.mocked(listSessionQueue).mockResolvedValue({
      session_id: 's1',
      items: [{ input_id: 21, text: '原文本', takeover: false, created_at: '2026-12-02T10:00:00Z' }],
    });
    vi.mocked(updateQueueItem).mockResolvedValue({ session_id: 's1', items: [] } as never);
    render(<AntApp><QueueControl sessionID="s1" /></AntApp>);
    fireEvent.click(screen.getByRole('button', { name: /队\s*列/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^编\s*辑$/ }));
    const ta = (await screen.findByPlaceholderText(/保存仅更新排队内容/)) as HTMLTextAreaElement;
    expect(ta.value).toBe('原文本');
    fireEvent.change(ta, { target: { value: '  新文本  ' } });
    fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }));
    await waitFor(() => expect(updateQueueItem).toHaveBeenCalledWith('s1', 21, '新文本', false));
  });

  it('编辑抽屉条目：保存并引导走 steer=true（#10）', async () => {
    vi.mocked(listSessionQueue).mockResolvedValue({
      session_id: 's1',
      items: [{ input_id: 21, text: '原文本', takeover: false, created_at: '2026-12-02T10:00:00Z' }],
    });
    vi.mocked(updateQueueItem).mockResolvedValue({ session_id: 's1', items: [] } as never);
    render(<AntApp><QueueControl sessionID="s1" /></AntApp>);
    fireEvent.click(screen.getByRole('button', { name: /队\s*列/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^编\s*辑$/ }));
    fireEvent.change(await screen.findByPlaceholderText(/保存仅更新排队内容/), { target: { value: '引导文本' } });
    fireEvent.click(screen.getByRole('button', { name: '保存并引导' }));
    await waitFor(() => expect(updateQueueItem).toHaveBeenCalledWith('s1', 21, '引导文本', true));
  });
});

describe('SessionTuners 思考档位/模型档案', () => {
  it('思考档位切换调 setSessionThinking 且本地标签即时更新', async () => {
    vi.mocked(setSessionThinking).mockResolvedValue({ session_id: 's1', thinking: 'on' } as never);
    render(<AntApp><SessionTuners session={session()} /></AntApp>);
    fireEvent.mouseEnter(screen.getByRole('button', { name: /自\s*动/ }));
    fireEvent.click(await screen.findByText(/深\s*思/));
    await waitFor(() => expect(setSessionThinking).toHaveBeenCalledWith('s1', 'on'));
    await waitFor(() => expect(screen.getByRole('button', { name: /深\s*思/ })).toBeTruthy());
  });

  it('模型档案下拉：装配清单单源，选中调 setSessionModel', async () => {
    vi.mocked(listModels).mockResolvedValue({ items: [{ name: 'deep', model: 'm-deep' }], anon_locked: false });
    vi.mocked(setSessionModel).mockResolvedValue({ session_id: 's1', model_profile: 'deep' } as never);
    render(<AntApp><SessionTuners session={session()} /></AntApp>);
    fireEvent.mouseEnter(await screen.findByRole('button', { name: /模型·自动/ }));
    fireEvent.click(await screen.findByText('deep · m-deep'));
    await waitFor(() => expect(setSessionModel).toHaveBeenCalledWith('s1', 'deep'));
  });
});

describe('GoalControl 目标驻留', () => {
  it('有目标：标签显示轮次；无目标：设目标入口', () => {
    const { container, rerender } = render(<AntApp><GoalControl session={session({ goal_status: 'active', goal_iteration: 2 })} /></AntApp>);
    expect(container.textContent).toContain('目标 · 第 2 轮');
    rerender(<AntApp><GoalControl session={session()} /></AntApp>);
    expect(screen.getByRole('button', { name: /设目标/ })).toBeTruthy();
  });
});