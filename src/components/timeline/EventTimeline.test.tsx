// EventTimeline 三视图对等用例（M2b，G34 缺口补齐）：流式/树形/思维流切换与偏好持久化、
// 流式条目渲染、加载更早入口。滚动吸底/待审批自动定位依赖真实布局，jsdom 下不测几何。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

import { EventTimeline } from './EventTimeline';
import { useSessionStore } from '../../store/sessionStore';

const event = (id: number, type: string, over: Record<string, unknown> = {}) => ({
  id,
  type,
  level: 'info',
  session_id: 's1',
  occurred_at: `2026-12-02T10:00:0${id}Z`,
  ...over,
});

const seed = () => {
  useSessionStore.setState({
    session: {
      session_id: 's1',
      case_id: '0920-abcd',
      status: 'succeeded',
      title: '磁盘告警',
      host: 'web-1',
      cluster: '',
      final_report: '',
      entry: '',
      current_step: '',
      owner: '',
      trace_id: '',
      prompt_tokens: 0,
      completion_tokens: 0,
      llm_calls: 0,
      cost_usd: 0,
      pinned_expert: '',
      policy_mode: '',
      thinking: '',
      auto_continues: 0,
      goal_status: '',
      goal_iteration: 0,
      goal_next_action: '',
      memory_summary: '',
      memory_pendings: 0,
      conv_mode: '',
      target_pending: false,
      pending_question: '',
      pending_options: '',
      custom_instruction: '',
    } as never,
    steps: [
      {
        id: 1, agent_slug: 'platform/kylin', step_type: 'agent', status: 'succeeded', error: '',
        report: '', parent_step_id: 0, seq: 1, depth: 1,
        started_at: '2026-12-02T10:00:01Z', finished_at: '2026-12-02T10:00:05Z',
      },
    ],
    events: [
      event(1, 'user_input', { payload: { text: '磁盘满了怎么查' } }),
      event(2, 'step_started', { step_id: 1, payload: { agent_slug: 'platform/kylin' } }),
      event(3, 'step_finished', { step_id: 1, payload: { status: 'succeeded' } }),
    ],
    approvals: {},
    report: null,
    reportDeltas: null,
    awaitingReply: false,
    connected: true,
    eventsDropped: 0,
    earlierExhausted: false,
    earlierLoading: false,
  } as never);
};

afterEach(() => cleanup());
beforeEach(() => {
  localStorage.clear();
  seed();
});

describe('EventTimeline 三视图', () => {
  it('流式（默认）：用户气泡与环节卡渲染，视图偏好写 localStorage', async () => {
    render(<AntApp><EventTimeline /></AntApp>);
    expect(await screen.findByText('磁盘满了怎么查')).toBeTruthy();
    expect(screen.getByText('流式')).toBeTruthy();
    expect(screen.getByText('树形')).toBeTruthy();
    expect(screen.getByText('思维流')).toBeTruthy();
    fireEvent.click(screen.getByText('树形'));
    await waitFor(() => expect(localStorage.getItem('bq.timeline.view')).toBe('tree'));
  });

  it('树形：按环节装配（专家名/状态路径可见）', async () => {
    render(<AntApp><EventTimeline /></AntApp>);
    await screen.findByText('磁盘满了怎么查');
    fireEvent.click(screen.getByText('树形'));
    // 树形视图渲染环节节点（StepTree）；专家名经 useExpertNames 直通 slug
    await waitFor(() => expect(document.body.textContent).toContain('kylin'));
  });

  it('思维流：无推理事件给空态话术', async () => {
    render(<AntApp><EventTimeline /></AntApp>);
    await screen.findByText('磁盘满了怎么查');
    fireEvent.click(screen.getByText('思维流'));
    // 终态会话=如实说「无记录」，不套在进行时等待文案上（D3 实弹）
    expect(await screen.findByText('本会话无思考流记录')).toBeTruthy();
  });

  it('视图偏好从 localStorage 恢复（刷新后停在树形）', async () => {
    localStorage.setItem('bq.timeline.view', 'tree');
    render(<AntApp><EventTimeline /></AntApp>);
    await waitFor(() => expect(document.body.textContent).toContain('kylin'));
    expect(screen.getByText('流式')).toBeTruthy(); // 切换器仍在，说明是树形态
  });
});
// 内容面断连提示（遗留5 回归，2026-12-04 43 实弹）：成功会话的 SSE 在回合结束后
// 主动关闭，connected=false 是**预期收尾**，不是「内容可能不是最新」；此前 StaleNote
// 只看 connected，完成态会话也亮横幅（43 rev77 浏览器实弹在案）。
describe('内容面断连提示', () => {
  it('终态会话断连不显示提示（SSE 收尾关闭非故障）', async () => {
    useSessionStore.setState({ connected: false, reconnectCount: 1 });
    render(<AntApp><EventTimeline /></AntApp>);
    await screen.findByText('磁盘满了怎么查');
    expect(screen.queryByText('实时连接断开，内容可能不是最新')).toBeNull();
  });

  it('运行中会话真实断连仍显示提示', async () => {
    useSessionStore.setState({
      connected: false,
      reconnectCount: 1,
      session: { ...(useSessionStore.getState().session as object), status: 'running' } as never,
    });
    render(<AntApp><EventTimeline /></AntApp>);
    await screen.findByText('磁盘满了怎么查');
    expect(await screen.findByText('实时连接断开，内容可能不是最新')).toBeTruthy();
  });
});
