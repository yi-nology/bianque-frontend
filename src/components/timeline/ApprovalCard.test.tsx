// @vitest-environment jsdom
// 审批卡委派联调测试（批C6）：403 APPROVAL_FORBIDDEN 且 data.can_delegate ⇒
// 内联展开候选人下拉 +「转交审批」，提交以 decision='delegate' + delegate_to 调
// API 并回读 getApproval 回刷（delegated_to 徽标显形）；L4 卡无委派入口（前端域
// 钳制，即使服务端误发 can_delegate 也不展开）；已决卡 approved_steps 回显（批C5 回归）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { useState } from 'react';
import { ApprovalCard } from './ApprovalCard';
import * as approvalsApi from '../../api/approvals';
import * as sessionsApi from '../../api/sessions';
import { ApiError } from '../../api/client';
import type { ApprovalView } from '../../types/api';

vi.mock('../../api/approvals', () => ({
  decide: vi.fn(),
  getApproval: vi.fn(),
  rework: vi.fn(),
}));

vi.mock('../../api/sessions', () => ({
  listSessionChainNodes: vi.fn(() => Promise.resolve({ session_id: 's1', nodes: [] })),
}));

const base = {
  approval_id: 'ap-c6-1',
  case_id: 'case-1',
  status: 'pending',
  request_type: 'restart_service',
  risk_level: 2,
  decision_note: '',
  session_id: 's1',
  llm_risk_assessment: '',
  plan_report: '',
  expires_at: new Date(Date.now() + 300_000).toISOString(),
  decided_by: '',
  created_at: new Date(Date.now() - 60_000).toISOString(),
  approved_steps: '',
};

// 宿主态仿真：真实宿主（ApprovalsView / timelineItems）在 onDecided(fresh) 后以
// fresh 重渲染卡片——直渲单测里 prop 不会变，徽标断言需这个最小状态壳承接。
function HostReplay({ initial }: { initial: ApprovalView }) {
  const [cur, setCur] = useState(initial);
  return <ApprovalCard approval={cur} onDecided={setCur} />;
}

// antd 6 rc-select 在 jsdom 的展开/选中：mousedown 展开；可交互选项是 portal 里的
// .ant-select-item-option（[role=listbox] 命中的是隐藏度量节点，点击无副作用）。
function pickOption(label: string) {
  return waitFor(() =>
    expect(document.querySelector(`.ant-select-item-option[title="${label}"]`)).toBeTruthy(),
  ).then(() => fireEvent.click(document.querySelector(`.ant-select-item-option[title="${label}"]`) as Element));
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ApprovalCard 委派联调（批C6）', () => {
  it('403 APPROVAL_FORBIDDEN + can_delegate ⇒ 展开候选人下拉，选 alice 以 delegate 转交并回刷徽标', async () => {
    vi.mocked(approvalsApi.decide).mockRejectedValueOnce(
      new ApiError(403, '你无权处理该审批', 'APPROVAL_FORBIDDEN', {
        can_delegate: true,
        candidates: ['alice', 'bob'],
      }),
    );
    vi.mocked(approvalsApi.decide).mockResolvedValueOnce({ status: 'pending', delegated_to: 'alice' });
    vi.mocked(approvalsApi.getApproval).mockResolvedValueOnce({ ...base, delegated_to: 'alice' } as never);

    render(
      <AntApp>
        <HostReplay initial={base as ApprovalView} />
      </AntApp>,
    );
    // 首次决策被 403 拒 ⇒ 委派区展开（antd 双字按钮自动插空格，name 用正则兼容）
    fireEvent.click(screen.getByRole('button', { name: /^批\s*准$/ }));
    expect(await screen.findByText(/你无权处理该审批，可转交给下列有权限成员/)).toBeTruthy();
    expect(screen.getByText('转交审批')).toBeTruthy();
    // 候选人下拉展开，alice/bob 两选项在场
    fireEvent.mouseDown(screen.getByRole('combobox'));
    await pickOption('alice');
    expect(document.querySelectorAll('.ant-select-item-option').length).toBe(2);
    // 转交：decision='delegate' + delegate_to='alice'
    fireEvent.click(screen.getByText('转交审批'));
    await waitFor(() =>
      expect(approvalsApi.decide).toHaveBeenCalledWith('ap-c6-1', 'delegate', '', '', '', undefined, 'alice'),
    );
    // 回读 getApproval 回刷卡片（宿主以 fresh 重渲染）
    expect(approvalsApi.getApproval).toHaveBeenCalledWith('ap-c6-1');
    // delegated_to 徽标显形（精确匹配，避免与成功 toast「已转交 alice 处理」撞匹配）
    expect(await screen.findByText('已转交 alice 待其决策')).toBeTruthy();
    // 转交区收起
    expect(screen.queryByText('转交审批')).toBeNull();
  });

  it('L4 卡即使 403 携带 can_delegate 也无委派入口（前端域钳制）', async () => {
    vi.mocked(approvalsApi.decide).mockRejectedValueOnce(
      new ApiError(403, '你无权处理该审批', 'APPROVAL_FORBIDDEN', {
        can_delegate: true,
        candidates: ['alice'],
      }),
    );
    render(
      <AntApp>
        <ApprovalCard approval={{ ...base, risk_level: 4 } as ApprovalView} />
      </AntApp>,
    );
    fireEvent.click(screen.getByRole('button', { name: '批准（第一次）' }));
    await waitFor(() => expect(approvalsApi.decide).toHaveBeenCalled());
    expect(screen.queryByText('转交审批')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('已决卡回显部分放行步骤（批C5 回归）', () => {
    render(
      <AntApp>
        <ApprovalCard
          approval={
            {
              ...base,
              status: 'approved',
              decided_by: 'zhang',
              decided_at: new Date().toISOString(),
              approved_steps: '[1,2]',
            } as ApprovalView
          }
        />
      </AntApp>,
    );
    expect(screen.getByText('部分放行：第 1、2 步')).toBeTruthy();
    expect(screen.queryByText('转交审批')).toBeNull();
  });
});

describe('ApprovalCard 退回重跑（#26，chain_gate）', () => {
  it('链闸门卡显示退回入口：默认最后节点，提交 decision=rework + target_node', async () => {
    vi.mocked(sessionsApi.listSessionChainNodes).mockResolvedValue({
      session_id: 's1',
      nodes: [
        { node_id: 'n1', status: 'succeeded' },
        { node_id: 'n2', status: 'waiting' },
      ],
    });
    vi.mocked(approvalsApi.rework).mockResolvedValue({ status: 'rejected' });
    vi.mocked(approvalsApi.getApproval).mockResolvedValue({
      ...base, approval_id: 'ap-rw-1', request_type: 'chain_gate', status: 'rejected', decided_by: 'alice',
    } as ApprovalView);
    render(<AntApp><ApprovalCard approval={{ ...base, approval_id: 'ap-rw-1', request_type: 'chain_gate' } as ApprovalView} /></AntApp>);

    fireEvent.click(await screen.findByRole('button', { name: /退回重跑/ }));
    const ta = await screen.findByPlaceholderText(/退回说明/);
    fireEvent.change(ta, { target: { value: '上游数据不对' } });
    await waitFor(() => expect(screen.getByText('n2 · waiting')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '确认退回' }));
    await waitFor(() => expect(approvalsApi.rework).toHaveBeenCalledWith('ap-rw-1', 'n2', '上游数据不对'));
  });

  it('非 chain_gate 不出退回入口', async () => {
    render(<AntApp><ApprovalCard approval={{ ...base, request_type: 'restart_service' } as ApprovalView} /></AntApp>);
    expect(screen.queryByRole('button', { name: /退回重跑/ })).toBeNull();
  });
});
