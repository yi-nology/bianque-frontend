// 会话视图壳对等用例（M2a 抽取件；M2b 收尾补测）：四分支选择（欢迎台/骨架/
// 登录引导/失败重试）+ 会话本体装配 + 中断回填让位提示。子视图打桩，只锁壳接线。
// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

const { injectMock } = vi.hoisted(() => ({ injectMock: vi.fn().mockResolvedValue(true) }));

vi.mock('../../api/sessions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/sessions')>();
  return { ...actual, cancelSession: vi.fn(), getSession: vi.fn(() => new Promise(() => {})) };
});
vi.mock('../../hooks/useInjectInput', () => ({
  useInjectInput: () => injectMock,
}));
vi.mock('./Welcome', () => ({
  Welcome: (p: { onCreated: (id: string) => void; onAdvanced: () => void }) => (
    <div data-testid="welcome">
      <button type="button" onClick={() => p.onCreated('new-1')}>发起</button>
    </div>
  ),
}));
vi.mock('./SessionHeader', () => ({ SessionHeader: () => <div data-testid="header" /> }));
vi.mock('./TargetPendingCard', () => ({ TargetPendingCard: () => <div data-testid="target" /> }));
vi.mock('./Composer', () => ({
  Composer: (p: { terminal: boolean; running: boolean; convMode: string; policyMode: string; onSubmit: (t: string, fids: string[]) => void }) => (
    <div data-testid="composer" data-terminal={String(p.terminal)} data-running={String(p.running)} data-conv={p.convMode} data-policy={p.policyMode}>
      <button type="button" onClick={() => p.onSubmit('hi', [])}>发送测试</button>
    </div>
  ),
}));
vi.mock('../timeline/EventTimeline', () => ({ EventTimeline: () => <div data-testid="timeline" /> }));
vi.mock('../workbench/WorkbenchDock', () => ({
  WorkbenchDock: (p: { sessionId: string; children: React.ReactNode }) => (
    <div data-testid="dock" data-session={p.sessionId}>{p.children}</div>
  ),
}));

import { useAuthStore } from '../../store/authStore';
import { useSessionStore } from '../../store/sessionStore';
import { useAssistantPrefStore } from '../../store/assistantPrefStore';
import { SessionView } from './SessionView';

const session = (over: Record<string, unknown> = {}) =>
  ({
    session_id: 's1', case_id: 'c1', status: 'running', title: '磁盘告警', host: 'h1', cluster: '',
    conv_mode: 'deep', policy_mode: 'confirm', target_pending: false, final_report: '',
    entry: '', current_step: '', owner: '', trace_id: '', prompt_tokens: 0,
    completion_tokens: 0, llm_calls: 0, cost_usd: 0, pinned_expert: '', thinking: '',
    auto_continues: 0, goal_status: '', goal_iteration: 0, goal_next_action: '',
    memory_summary: '', memory_pendings: 0, pending_question: '', pending_options: '',
    custom_instruction: '',
    ...over,
  }) as never;

afterEach(() => cleanup());
beforeEach(() => {
  vi.clearAllMocks();
  useSessionStore.setState({
    selectedId: null, session: null, detailError: false, inputKeptTick: 0,
  } as never);
  useAuthStore.setState({ role: 'admin', identity: 'alice' } as never);
  useAssistantPrefStore.setState({
    pref: { custom_rules: '', thinking: '', policy_mode: '', steer_on_send: false },
    identity: 'alice', loaded: true, loading: false,
  });
});

const wrap = (ui: ReactElement) => render(<AntApp>{ui}</AntApp>);

describe('SessionView 三分支 + 本体', () => {
  it('未选中会话 → 欢迎台', () => {
    const { container } = wrap(<SessionView />);
    expect(container.querySelector('[data-testid="welcome"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="dock"]')).toBeNull();
  });

  it('选中未回包 → 骨架加载态（不误报失败）', () => {
    useSessionStore.setState({ selectedId: 's1' } as never);
    wrap(<SessionView />);
    expect(screen.getByLabelText('加载会话详情')).toBeTruthy();
  });

  it('详情失败（匿名）→ 登录引导，不是「服务挂了」红字', () => {
    useAuthStore.setState({ role: 'anonymous' } as never);
    useSessionStore.setState({ selectedId: 's1', detailError: true } as never);
    wrap(<SessionView />);
    expect(screen.getByText('登录后可见')).toBeTruthy();
    expect(screen.queryByText('会话详情加载失败')).toBeNull();
  });

  it('详情失败（登录态）→ ErrorPanel 可重试', () => {
    useSessionStore.setState({ selectedId: 's1', detailError: true } as never);
    wrap(<SessionView />);
    expect(screen.getByText('会话详情加载失败')).toBeTruthy();
    expect(screen.getByRole('button', { name: /重\s*试/ })).toBeTruthy();
  });

  it('会话本体 → Header/Timeline/Composer 装进 Dock，模式与终态透传', () => {
    useSessionStore.setState({ selectedId: 's1', session: session() } as never);
    const { container } = wrap(<SessionView />);
    expect(container.querySelector('[data-testid="dock"]')?.getAttribute('data-session')).toBe('s1');
    expect(container.querySelector('[data-testid="header"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="timeline"]')).toBeTruthy();
    const composer = container.querySelector('[data-testid="composer"]') as HTMLElement;
    expect(composer.getAttribute('data-conv')).toBe('deep');
    expect(composer.getAttribute('data-policy')).toBe('confirm');
    expect(composer.getAttribute('data-running')).toBe('true');
    expect(composer.getAttribute('data-terminal')).toBe('false');
  });

  it('中断回填让位：inputKeptTick 边沿弹「已保留你的输入」', async () => {
    const { rerender } = wrap(<SessionView />);
    useSessionStore.setState({ inputKeptTick: 1 } as never);
    rerender(<AntApp><SessionView /></AntApp>);
    expect(await screen.findByText('已保留你的输入')).toBeTruthy();
  });

  it('欢迎台发起 → onCreated 走 refresh+select（写选中态）', async () => {
    const selectSpy = vi.spyOn(useSessionStore.getState(), 'selectSession');
    wrap(<SessionView />);
    screen.getByRole('button', { name: '发起' }).click();
    await waitFor(() => expect(selectSpy).toHaveBeenCalledWith('new-1'));
    selectSpy.mockRestore();
  });

  it('消息发送偏好=立即发送：运行中常规发送走 takeover=true（引导/接管）', async () => {
    useSessionStore.setState({ selectedId: 's1', session: session() } as never);
    useAssistantPrefStore.setState({
      pref: { custom_rules: '', thinking: '', policy_mode: '', steer_on_send: true },
      identity: 'alice', loaded: true, loading: false,
    });
    wrap(<SessionView />);
    fireEvent.click(screen.getByRole('button', { name: '发送测试' }));
    await waitFor(() =>
      expect(injectMock).toHaveBeenCalledWith('s1', 'hi', { takeover: true, fileIds: [] }),
    );
  });

  it('缺省排队：运行中常规发送 takeover=false（不改存量行为）', async () => {
    useSessionStore.setState({ selectedId: 's1', session: session() } as never);
    wrap(<SessionView />);
    fireEvent.click(screen.getByRole('button', { name: '发送测试' }));
    await waitFor(() =>
      expect(injectMock).toHaveBeenCalledWith('s1', 'hi', { takeover: false, fileIds: [] }),
    );
  });
});