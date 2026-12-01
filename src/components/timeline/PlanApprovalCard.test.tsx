// @vitest-environment jsdom
// 计划卡测试（批F2）：request_type=plan 分族卡面。清单=事件窗最新 todo_updated 投影
// （TodoProgressPanel.latestTodos 单源，三态同词表：done 划线/in_progress 高亮/pending
// 空心）；三钮提交形态钉死——「批准并执行」approved+execute=true、「仅认可方案」
// execute=false、「拒绝修订」rejected 不带 execute；提交后回读 getApproval 刷新已决态。
// F1 评审 I-1 两击合同（后端 TestPlanDecideExecuteL4TwoStrikeContract 成对）：L4 plan 单
// 「批准并执行」「仅认可方案」两击均携带各自 execute 值（第二击不带=意图丢弃 plan-only
// 收尾）；403 委派通道零回归；非 plan 类型 ApprovalCard 渲染不变（回归面）。
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { useState } from 'react';
import { PlanApprovalCard } from './PlanApprovalCard';
import { ApprovalCard } from './ApprovalCard';
import * as approvalsApi from '../../api/approvals';
import { ApiError } from '../../api/client';
import { useSessionStore } from '../../store/sessionStore';
import type { ApprovalView } from '../../types/api';
import type { WireEvent } from '../../types/domain';

vi.mock('../../api/approvals', () => ({
  decide: vi.fn(),
  getApproval: vi.fn(),
}));

const base = {
  approval_id: 'ap-f2-1',
  case_id: 'case-1',
  status: 'pending',
  request_type: 'plan',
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

const TODOS = [
  { content: '采集内存证据', status: 'done' },
  { content: '定位根因', status: 'in_progress' },
  { content: '给出结论', status: 'pending' },
];

// 部分放行 fixture（批F2 fix I-2）：plan_report 带 ≥2 步（looksLikeReport 需
// conclusion/summary/agent_name 之一）；步骤带模型自带序号前缀，Picker 内剥显。
const PLAN_REPORT = JSON.stringify({
  agent_name: 'change-control',
  conclusion: '需要滚动重启 api 服务修复内存泄漏',
  recommendation: { action: '执行处置', steps: ['1. 采集内存证据', '2. 滚动重启 api 服务'], requires_execution: true },
});

function todoEv(id: number, todos: unknown[]): WireEvent {
  return { id, type: 'todo_updated', payload: { agent: 'a', todos, done: 0, total: todos.length } } as unknown as WireEvent;
}

// 宿主态仿真（同 ApprovalCard.test 宿主壳）：onDecided(fresh) 后以 fresh 重渲染，
// L4 两击按钮换名/已决态断言都靠它承接。
function HostReplay({ initial }: { initial: ApprovalView }) {
  const [cur, setCur] = useState(initial);
  return <PlanApprovalCard approval={cur} onDecided={setCur} />;
}

// antd 6 rc-select 在 jsdom 的展开/选中（同 ApprovalCard.test 配方）。
function pickOption(label: string) {
  return waitFor(() =>
    expect(document.querySelector(`.ant-select-item-option[title="${label}"]`)).toBeTruthy(),
  ).then(() => fireEvent.click(document.querySelector(`.ant-select-item-option[title="${label}"]`) as Element));
}

beforeEach(() => {
  // 缺省宿主=同会话（session_id 对齐 base）：清单投影归属闸（fix I-1）放行
  useSessionStore.setState({ events: [], session: { session_id: 's1' } as never });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PlanApprovalCard 清单投影（批F2）', () => {
  it('pending 计划卡渲染事件窗最新清单：done 划线/in_progress 高亮/pending 空心（同 TodoProgressPanel 词表）+ 三钮齐备', () => {
    useSessionStore.setState({ events: [todoEv(1, TODOS)] });
    const { container } = render(
      <AntApp>
        <PlanApprovalCard approval={base as ApprovalView} />
      </AntApp>,
    );
    expect(screen.getByText('执行清单')).toBeTruthy();
    expect(container.textContent).toContain('1/3');
    expect(screen.getByText('采集内存证据')).toBeTruthy();
    expect(screen.getByText('定位根因')).toBeTruthy();
    expect(screen.getByText('给出结论')).toBeTruthy();
    // 三态词表：done=勾图标+划线、in_progress=箭头+加粗高亮、pending=空心圆
    expect((screen.getByText('采集内存证据') as HTMLElement).style.textDecoration).toBe('line-through');
    expect((screen.getByText('定位根因') as HTMLElement).style.fontWeight).toBe('600');
    expect(container.querySelectorAll('.anticon-check-circle')).toHaveLength(1);
    expect(container.querySelectorAll('.anticon-caret-right')).toHaveLength(1);
    // 三钮：批准并执行 / 仅认可方案 / 拒绝修订
    expect(screen.getByRole('button', { name: '批准并执行' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '仅认可方案' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '拒绝修订' })).toBeTruthy();
  });

  it('事件窗无 todo_updated 不渲染清单区（跨会话审批中心诚实面），三钮照常', () => {
    useSessionStore.setState({ events: [{ id: 1, type: 'text', payload: {} } as unknown as WireEvent] });
    render(
      <AntApp>
        <PlanApprovalCard approval={base as ApprovalView} />
      </AntApp>,
    );
    expect(screen.queryByText('执行清单')).toBeNull();
    expect(screen.getByRole('button', { name: '批准并执行' })).toBeTruthy();
  });
});

describe('PlanApprovalCard 会话归属闸（批F2 fix I-1）', () => {
  it('他会话 plan 单不投影本会话 todo 窗口（审批中心同 SPA 路由不误标他会话进度）', () => {
    // store 事件窗/会话=当前打开的 s-other；审批单属 s1 ⇒ 清单不渲染、决策面不受影响
    useSessionStore.setState({ events: [todoEv(1, TODOS)], session: { session_id: 's-other' } as never });
    render(
      <AntApp>
        <PlanApprovalCard approval={base as ApprovalView} />
      </AntApp>,
    );
    expect(screen.queryByText('执行清单')).toBeNull();
    expect(screen.queryByText('采集内存证据')).toBeNull();
    expect(screen.getByRole('button', { name: '批准并执行' })).toBeTruthy();
  });
});

describe('PlanApprovalCard 部分放行子集（批F2 fix I-2）', () => {
  it('≥2 步渲染子集勾选；勾第 1 步点「批准并执行」⇒ approved_steps=[1] + execute=true', async () => {
    vi.mocked(approvalsApi.decide).mockResolvedValueOnce({ status: 'approved' });
    vi.mocked(approvalsApi.getApproval).mockResolvedValueOnce({ ...base, plan_report: PLAN_REPORT, status: 'approved', decided_by: 'zhang', decided_at: new Date().toISOString() } as never);
    const { container } = render(
      <AntApp>
        <PlanApprovalCard approval={{ ...base, plan_report: PLAN_REPORT } as ApprovalView} />
      </AntApp>,
    );
    // 子集区在场（PartialStepsPicker 单源：全选/清空钮 + 2 勾选框，序号前缀剥显）
    expect(screen.getByText(/部分放行（可选）/)).toBeTruthy();
    expect(container.querySelectorAll('input[type=checkbox]')).toHaveLength(2);
    expect(container.textContent).toContain('滚动重启 api 服务');
    fireEvent.click(container.querySelectorAll('input[type=checkbox]')[0]);
    expect(screen.getByText(/部分放行模式：将只执行第 1 步/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '批准并执行' }));
    await waitFor(() =>
      expect(approvalsApi.decide).toHaveBeenCalledWith('ap-f2-1', 'approved', '', '', '', [1], undefined, true),
    );
  });

  it('全选=全量放行归一：approved_steps 不上报（undefined）', async () => {
    vi.mocked(approvalsApi.decide).mockResolvedValueOnce({ status: 'approved' });
    vi.mocked(approvalsApi.getApproval).mockResolvedValueOnce({ ...base, plan_report: PLAN_REPORT, status: 'approved', decided_by: 'zhang', decided_at: new Date().toISOString() } as never);
    render(
      <AntApp>
        <PlanApprovalCard approval={{ ...base, plan_report: PLAN_REPORT } as ApprovalView} />
      </AntApp>,
    );
    fireEvent.click(screen.getByRole('button', { name: '全选' }));
    expect(screen.getByText(/已全选：等同批准全部步骤（全量放行，不按子集上报）/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '批准并执行' }));
    await waitFor(() =>
      expect(approvalsApi.decide).toHaveBeenCalledWith('ap-f2-1', 'approved', '', '', '', undefined, undefined, true),
    );
  });

  it('L4 两击子集门控（C5 单源语义）：首击不带子集防旧子集永驻，二击子集随单落库；两击均带 execute=true', async () => {
    const l4Plan = { ...base, risk_level: 4, plan_report: PLAN_REPORT };
    vi.mocked(approvalsApi.decide).mockResolvedValue({ status: 'pending' });
    vi.mocked(approvalsApi.getApproval)
      .mockResolvedValueOnce({ ...l4Plan, l4_first_at: new Date().toISOString() } as never)
      .mockResolvedValueOnce({ ...l4Plan, status: 'approved', l4_first_at: new Date().toISOString(), decided_by: 'zhang', decided_at: new Date().toISOString() } as never);
    const { container } = render(
      <AntApp>
        <HostReplay initial={l4Plan as ApprovalView} />
      </AntApp>,
    );
    fireEvent.change(screen.getByPlaceholderText('确认执行 plan'), { target: { value: '确认执行 plan' } });
    fireEvent.click(container.querySelectorAll('input[type=checkbox]')[0]);
    fireEvent.click(screen.getByRole('button', { name: '批准并执行（第一次）' }));
    // 首击：execute 带而子集不带（stepsToSubmit L4 门控，首击落库会被二击全选改选覆盖出缝隙）
    await waitFor(() =>
      expect(approvalsApi.decide).toHaveBeenNthCalledWith(1, 'ap-f2-1', 'approved', '确认执行 plan', '', '', undefined, undefined, true),
    );
    await waitFor(() => expect(document.querySelector('.ant-btn-loading')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /批准并执行（第二次·需短语）$/ }));
    // 二击：子集随单落库 + execute（引擎按子集执行、其余 SKIPPED）
    await waitFor(() =>
      expect(approvalsApi.decide).toHaveBeenNthCalledWith(2, 'ap-f2-1', 'approved', '确认执行 plan', '', '', [1], undefined, true),
    );
  });
});

describe('PlanApprovalCard 三钮提交形态（批F2）', () => {
  it('「批准并执行」以 decision=approved + execute=true 提交，并回读 getApproval 刷新已决态', async () => {
    vi.mocked(approvalsApi.decide).mockResolvedValueOnce({ status: 'approved' });
    vi.mocked(approvalsApi.getApproval).mockResolvedValueOnce({
      ...base,
      status: 'approved',
      decided_by: 'zhang',
      decided_at: new Date().toISOString(),
    } as never);
    render(
      <AntApp>
        <HostReplay initial={base as ApprovalView} />
      </AntApp>,
    );
    fireEvent.click(screen.getByRole('button', { name: '批准并执行' }));
    await waitFor(() =>
      expect(approvalsApi.decide).toHaveBeenCalledWith('ap-f2-1', 'approved', '', '', '', undefined, undefined, true),
    );
    expect(approvalsApi.getApproval).toHaveBeenCalledWith('ap-f2-1');
    // 已决态收敛：三钮退场、决策人回显（宿主以 fresh 重渲染）
    await waitFor(() => expect(screen.queryByRole('button', { name: '批准并执行' })).toBeNull());
    expect(screen.getByText(/决策人：zhang/)).toBeTruthy();
  });

  it('「仅认可方案」以 decision=approved + execute=false 提交', async () => {
    vi.mocked(approvalsApi.decide).mockResolvedValueOnce({ status: 'approved' });
    vi.mocked(approvalsApi.getApproval).mockResolvedValueOnce({ ...base, status: 'approved', decided_by: 'zhang', decided_at: new Date().toISOString() } as never);
    render(
      <AntApp>
        <PlanApprovalCard approval={base as ApprovalView} />
      </AntApp>,
    );
    fireEvent.click(screen.getByRole('button', { name: '仅认可方案' }));
    await waitFor(() =>
      expect(approvalsApi.decide).toHaveBeenCalledWith('ap-f2-1', 'approved', '', '', '', undefined, undefined, false),
    );
  });

  it('「拒绝修订」以 decision=rejected 提交且不带 execute（F1：deny 方向不落意图帧）', async () => {
    vi.mocked(approvalsApi.decide).mockResolvedValueOnce({ status: 'rejected' });
    vi.mocked(approvalsApi.getApproval).mockResolvedValueOnce({ ...base, status: 'rejected', decided_by: 'zhang', decided_at: new Date().toISOString() } as never);
    render(
      <AntApp>
        <PlanApprovalCard approval={base as ApprovalView} />
      </AntApp>,
    );
    fireEvent.click(screen.getByRole('button', { name: '拒绝修订' }));
    await waitFor(() =>
      expect(approvalsApi.decide).toHaveBeenCalledWith('ap-f2-1', 'rejected', '', '', '', undefined, undefined, undefined),
    );
  });
});

describe('PlanApprovalCard L4 两击合同（F1 评审 I-1 钉）', () => {
  it('「批准并执行」L4 两击均携带 execute=true（第二击不带=意图丢弃 plan-only 收尾，合同禁止）', async () => {
    const l4Base = { ...base, risk_level: 4 };
    vi.mocked(approvalsApi.decide).mockResolvedValue({ status: 'pending' });
    vi.mocked(approvalsApi.getApproval)
      // 首击受理：单仍 pending、L4FirstAt 落定（无意图帧=上游 MarkL4First 受理形态）
      .mockResolvedValueOnce({ ...l4Base, l4_first_at: new Date().toISOString() } as never)
      // 二击：approved 终态 + 意图帧落定（execute=true 正例）
      .mockResolvedValueOnce({ ...l4Base, status: 'approved', l4_first_at: new Date().toISOString(), decided_by: 'zhang', decided_at: new Date().toISOString() } as never);
    render(
      <AntApp>
        <HostReplay initial={l4Base as ApprovalView} />
      </AntApp>,
    );
    fireEvent.change(screen.getByPlaceholderText('确认执行 plan'), { target: { value: '确认执行 plan' } });
    fireEvent.click(screen.getByRole('button', { name: '批准并执行（第一次）' }));
    await waitFor(() =>
      expect(approvalsApi.decide).toHaveBeenNthCalledWith(1, 'ap-f2-1', 'approved', '确认执行 plan', '', '', undefined, undefined, true),
    );
    // 首击受理回读后进二击态（短语保留供二击）。antd loading 钮吞点击（handleClick 对
    // innerLoading preventDefault）——先等 busy 清零再点；jsdom 不跑离场动效，坍缩的
    // loading 图标（aria-label="loading"）恒残留 DOM ⇒ 可访问名永久带 'loading ' 前缀，
    // 二击名断言用 $ 锚定正则兼容（前缀不参匹配）。
    await waitFor(() => expect(document.querySelector('.ant-btn-loading')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /批准并执行（第二次·需短语）$/ }));
    await waitFor(() =>
      expect(approvalsApi.decide).toHaveBeenNthCalledWith(2, 'ap-f2-1', 'approved', '确认执行 plan', '', '', undefined, undefined, true),
    );
  });

  it('「仅认可方案」L4 两击同理均携带 execute=false', async () => {
    const l4Base = { ...base, risk_level: 4 };
    vi.mocked(approvalsApi.decide).mockResolvedValue({ status: 'pending' });
    vi.mocked(approvalsApi.getApproval)
      .mockResolvedValueOnce({ ...l4Base, l4_first_at: new Date().toISOString() } as never)
      .mockResolvedValueOnce({ ...l4Base, status: 'approved', l4_first_at: new Date().toISOString(), decided_by: 'zhang', decided_at: new Date().toISOString() } as never);
    render(
      <AntApp>
        <HostReplay initial={l4Base as ApprovalView} />
      </AntApp>,
    );
    fireEvent.change(screen.getByPlaceholderText('确认执行 plan'), { target: { value: '确认执行 plan' } });
    fireEvent.click(screen.getByRole('button', { name: '仅认可方案（第一次）' }));
    await waitFor(() =>
      expect(approvalsApi.decide).toHaveBeenNthCalledWith(1, 'ap-f2-1', 'approved', '确认执行 plan', '', '', undefined, undefined, false),
    );
    await waitFor(() => expect(document.querySelector('.ant-btn-loading')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /仅认可方案（第二次·需短语）$/ }));
    await waitFor(() =>
      expect(approvalsApi.decide).toHaveBeenNthCalledWith(2, 'ap-f2-1', 'approved', '确认执行 plan', '', '', undefined, undefined, false),
    );
  });
});

describe('PlanApprovalCard 403 委派通道（零回归）', () => {
  it('403 APPROVAL_FORBIDDEN + can_delegate ⇒ 展开转交区，delegate 提交不带 execute', async () => {
    vi.mocked(approvalsApi.decide)
      .mockRejectedValueOnce(
        new ApiError(403, '你无权处理该审批', 'APPROVAL_FORBIDDEN', {
          can_delegate: true,
          candidates: ['alice', 'bob'],
        }),
      )
      .mockResolvedValueOnce({ status: 'pending', delegated_to: 'alice' });
    vi.mocked(approvalsApi.getApproval).mockResolvedValueOnce({ ...base, delegated_to: 'alice' } as never);
    render(
      <AntApp>
        <HostReplay initial={base as ApprovalView} />
      </AntApp>,
    );
    fireEvent.click(screen.getByRole('button', { name: '批准并执行' }));
    expect(await screen.findByText(/你无权处理该审批，可转交给下列有权限成员/)).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole('combobox'));
    await pickOption('alice');
    fireEvent.click(screen.getByText('转交审批'));
    // 第 1 次调用=被 403 拒的批准并执行（意图），第 2 次=转交——钉第 2 次形态
    //（delegate 调用不带 execute：8 参位与 omit 不等价，断言按调用点实参 7 参钉）
    await waitFor(() =>
      expect(approvalsApi.decide).toHaveBeenNthCalledWith(2, 'ap-f2-1', 'delegate', '', '', '', undefined, 'alice'),
    );
    // 宽轮询窗：决策管线 setCur 的落帧在 jsdom+React19 act 环境下可 >1s（同 L4 用例）
    expect(await screen.findByText('已转交 alice 待其决策', undefined, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText('转交审批')).toBeNull();
  });
});

describe('ApprovalCard request_type 分派回归面（批F2）', () => {
  it('非 plan 类型渲染不变：仍是批准/驳回双钮，无计划卡三钮', () => {
    render(
      <AntApp>
        <ApprovalCard approval={{ ...base, request_type: 'restart_service' } as ApprovalView} />
      </AntApp>,
    );
    expect(screen.getByRole('button', { name: /^批\s*准$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^驳\s*回$/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '批准并执行' })).toBeNull();
    expect(screen.queryByRole('button', { name: '仅认可方案' })).toBeNull();
    expect(screen.queryByRole('button', { name: '拒绝修订' })).toBeNull();
  });

  it('plan 类型分派计划卡：三钮在场、双钮退场', () => {
    render(
      <AntApp>
        <ApprovalCard approval={base as ApprovalView} />
      </AntApp>,
    );
    expect(screen.getByRole('button', { name: '批准并执行' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '仅认可方案' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '拒绝修订' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^驳\s*回$/ })).toBeNull();
  });
});
