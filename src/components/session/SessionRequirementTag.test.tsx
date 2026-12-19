// SessionRequirementTag 单测（LoopForge 会话主需求对齐）：回填标题、更换关联、解除关联、
// 未关联弱入口与只读隐藏。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { SessionRequirementTag } from './SessionRequirementTag';
import { useSessionStore } from '../../store/sessionStore';
import { getRequirement, linkRequirement, listRequirements, unlinkRequirement } from '../../api/requirements';
import type { RequirementView } from '../../api/requirements';
import type { SessionView } from '../../types/api';

vi.mock('../../api/requirements', () => ({
  getRequirement: vi.fn(),
  listRequirements: vi.fn(),
  linkRequirement: vi.fn(),
  unlinkRequirement: vi.fn(),
}));

const req7 = {
  requirement_id: 7, title: '支付网关升级', status: 'in_progress', priority: 'high',
  source_type: 'manual', created_at: '', updated_at: '', session_ids: ['sess-1'],
} as RequirementView;
const req8 = {
  requirement_id: 8, title: '工单分诊优化', status: 'open', priority: 'medium',
  source_type: 'manual', created_at: '', updated_at: '', session_ids: [],
} as RequirementView;

function sessionOf(requirementID?: string): SessionView {
  return {
    session_id: 'sess-1', case_id: 'C-1', owner: 'alice', entry: '', host: 'localhost',
    status: 'running', current_step: '', title: '示例会话', final_report: '', trace_id: '',
    prompt_tokens: 0, completion_tokens: 0, llm_calls: 0, cost_usd: 0, pinned_expert: '',
    policy_mode: 'confirm', thinking: 'auto', auto_continues: 0, goal_status: '',
    goal_iteration: 0, cluster: '', goal_next_action: '', memory_summary: '', memory_pendings: 0,
    conv_mode: 'auto', target_pending: false, pending_question: '', pending_options: '',
    custom_instruction: '', requirement_id: requirementID,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getRequirement).mockResolvedValue(req7);
  vi.mocked(listRequirements).mockResolvedValue({ items: [req7, req8], next_cursor: '' });
  vi.mocked(linkRequirement).mockResolvedValue({ requirement: req8 } as never);
  vi.mocked(unlinkRequirement).mockResolvedValue({ requirement: req7 } as never);
});
afterEach(() => cleanup());

describe('SessionRequirementTag', () => {
  it('已关联：回填需求标题；打开弹层可更换为另一需求（link + 刷新详情）', async () => {
    const retry = vi.fn();
    useSessionStore.setState({ retryDetail: retry } as never);
    render(<AntApp><SessionRequirementTag session={sessionOf('7')} /></AntApp>);
    expect(await screen.findByText('支付网关升级')).toBeTruthy();
    fireEvent.click(screen.getByText('支付网关升级'));
    expect(await screen.findByText('工单分诊优化')).toBeTruthy();
    fireEvent.click(screen.getByText('工单分诊优化'));
    await waitFor(() => expect(linkRequirement).toHaveBeenCalledWith(8, 'sess-1'));
    await waitFor(() => expect(retry).toHaveBeenCalled());
  });

  it('已关联：可解除关联（unlink + 刷新详情），随后回落「+ 需求」弱入口', async () => {
    const retry = vi.fn();
    useSessionStore.setState({ retryDetail: retry } as never);
    render(<AntApp><SessionRequirementTag session={sessionOf('7')} /></AntApp>);
    expect(await screen.findByText('支付网关升级')).toBeTruthy();
    fireEvent.click(screen.getByText('支付网关升级'));
    fireEvent.click(await screen.findByText('解除关联'));
    await waitFor(() => expect(unlinkRequirement).toHaveBeenCalledWith(7, 'sess-1'));
    await waitFor(() => expect(retry).toHaveBeenCalled());
    expect(await screen.findByText('+ 需求')).toBeTruthy();
  });

  it('未关联：展示「+ 需求」弱入口；点击可打开需求列表', async () => {
    render(<AntApp><SessionRequirementTag session={sessionOf()} /></AntApp>);
    fireEvent.click(screen.getByText('+ 需求'));
    expect(await screen.findByText('支付网关升级')).toBeTruthy();
    expect(listRequirements).toHaveBeenCalledWith({ limit: 100 });
  });

  it('只读形态：未关联隐藏入口；已关联只展示标题（无操作弹层）', async () => {
    const { rerender } = render(<AntApp><SessionRequirementTag session={sessionOf()} readonly /></AntApp>);
    expect(screen.queryByText('+ 需求')).toBeNull();
    rerender(<AntApp><SessionRequirementTag session={sessionOf('7')} readonly /></AntApp>);
    expect(await screen.findByText('支付网关升级')).toBeTruthy();
    fireEvent.click(screen.getByText('支付网关升级'));
    expect(screen.queryByText('解除关联')).toBeNull();
    expect(listRequirements).not.toHaveBeenCalled();
  });
});
