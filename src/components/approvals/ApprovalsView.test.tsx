// ApprovalsView 组件测试（jsdom）：mock 列表 API，验证状态 Tab、行渲染、会话短码列与空态。
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';
import type { ApprovalListView } from '../../types/api';
import { ApprovalsView } from './ApprovalsView';

vi.mock('../../api/approvals', async (orig) => ({
  ...(await orig<typeof import('../../api/approvals')>()),
  listApprovals: vi.fn(async (): Promise<ApprovalListView> => pendingTwo),
  decide: vi.fn(async () => ({ status: 'approved' })),
}));

import { decide, listApprovals } from '../../api/approvals';

const mkApproval = (id: string, overrides: Record<string, unknown> = {}) => ({
  approval_id: id,
  case_id: `0913-${id.slice(-4)}`,
  status: 'pending' as const,
  request_type: 'tune',
  risk_level: 2,
  decision_note: '',
  session_id: `sess-${id}`,
  llm_risk_assessment: '',
  plan_report: '',
  expires_at: '2026-09-13T12:00:00+08:00',
  decided_by: '',
  approved_steps: "", created_at: '2026-09-13T06:00:00+08:00',
  ...overrides,
});

const pendingTwo: ApprovalListView = {
  items: [mkApproval('appr-a'), mkApproval('appr-b', { risk_level: 4, l4_first_at: '2026-09-13T06:05:00+08:00' })],
  total: 2,
};

const pendingMixed: ApprovalListView = {
  items: [
    mkApproval('appr-low', {
      plan_report: JSON.stringify({
        agent_name: 'memory-analysis',
        conclusion: '内存水位偏高',
        recommendation: { action: '重启占用异常的 java 进程并观察 swap 回落', steps: ['systemctl restart app'] },
      }),
    }),
    mkApproval('appr-high', { risk_level: 4 }),
  ],
  total: 2,
};

// usePersistedState（页签/视图/风险滤落 localStorage）跨用例残留——夹具级清场
//（模块级：对全文件所有 describe 生效；jsdom localStorage 同文件共享）。
beforeEach(() => localStorage.clear());

describe('批六五十：搜索/风险过滤/方案摘要', () => {
  beforeAll(() => {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
      dispatchEvent() { return false; },
    })) as unknown as typeof window.matchMedia;
  });
  // mockResolvedValue 会盖掉顶部工厂的 pendingTwo——用例结束必须还原，否则后续
  // describe 的旧用例（依赖 appr-a）吃到 pendingMixed 而红。
  afterEach(() => {
    cleanup();
    vi.mocked(listApprovals).mockReset();
    vi.mocked(listApprovals).mockResolvedValue(pendingTwo);
  });

  it('pending 行决策列渲染方案动作摘要（点开前可判读）', async () => {
    vi.mocked(listApprovals).mockResolvedValue(pendingMixed);
    render(<AntApp><ApprovalsView /></AntApp>);
    expect(await screen.findByText(/重启占用异常的 java 进程/)).toBeTruthy();
  });

  it('仅高危 ≥L3 过滤掉低风险行', async () => {
    vi.mocked(listApprovals).mockResolvedValue(pendingMixed);
    render(<AntApp><ApprovalsView /></AntApp>);
    await screen.findByText('appr-low');
    fireEvent.click(screen.getByText('仅高危 ≥L3'));
    expect(screen.queryByText('appr-low')).toBeFalsy();
    expect(screen.getByText('appr-high')).toBeTruthy();
  });

  it('搜索框按方案文本过滤（AND 词命中摘要）', async () => {
    vi.mocked(listApprovals).mockResolvedValue(pendingMixed);
    render(<AntApp><ApprovalsView /></AntApp>);
    await screen.findByText('appr-high');
    fireEvent.change(screen.getByLabelText('搜索审批单'), { target: { value: 'java 进程' } });
    expect(screen.getByText('appr-low')).toBeTruthy();
    expect(screen.queryByText('appr-high')).toBeFalsy();
  });

  it('planActionSummary：无 recommendation.action 回落 conclusion，坏 JSON 回落 null', async () => {
    const { planActionSummary } = await import('./ApprovalsView');
    expect(planActionSummary('not json at all')).toBeNull();
    expect(planActionSummary(JSON.stringify({ conclusion: '仅结论无动作' }))).toBe('仅结论无动作');
    // 真实 plan_report 必带 conclusion（looksLikeReport 守卫字段），夹具同形态
    expect(
      planActionSummary(
        JSON.stringify({ conclusion: 'x', recommendation: { action: '  清理 /tmp 大文件 ' } }),
      ),
    ).toBe('清理 /tmp 大文件');
  });
});

describe('ApprovalsView', () => {
  beforeAll(() => {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
      dispatchEvent() { return false; },
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => cleanup());

  it('渲染待审批行：短码会话列、风险 Tag、L4 二次确认态、共 N 单', async () => {
    render(<AntApp><ApprovalsView /></AntApp>);
    expect(await screen.findByText('appr-a')).toBeTruthy();
    fireEvent.click(screen.getByText('表格'));
    expect(await screen.findByText('共 2 单')).toBeTruthy();
    expect(screen.getAllByText(/0913-/).length).toBeGreaterThanOrEqual(2); // 会话列显示 case 短码
    expect(screen.getByText('待二次确认')).toBeTruthy(); // l4_first_at 且 pending
  });

  it('切换已驳回 Tab 拉取对应状态列表', async () => {
    const rejected: ApprovalListView = {
      items: [mkApproval('appr-r', { status: 'rejected' as const })],
      total: 1,
    };
    vi.mocked(listApprovals).mockImplementation(async (status: string) =>
      status === 'rejected' ? rejected : pendingTwo,
    );
    render(<AntApp><ApprovalsView /></AntApp>);
    fireEvent.click(await screen.findByRole('tab', { name: '已驳回' }));
    await screen.findByText('appr-r');
    expect(listApprovals).toHaveBeenLastCalledWith('rejected'); // limit/offset 由真实 api 层缺省
  });

  it('pending 空列表显示空态插画文案', async () => {
    vi.mocked(listApprovals).mockResolvedValue({ items: [], total: 0 });
    render(<AntApp><ApprovalsView /></AntApp>);
    expect(await screen.findByText('当前没有待审批的高危操作')).toBeTruthy();
  });

  it('已决行回显部分放行 Tag（approved_steps 非空才渲染，批C5）', async () => {
    const decided: ApprovalListView = {
      items: [
        mkApproval('appr-p', { status: 'approved' as const, decided_by: 'zhang', approved_steps: '[1,3]' }),
        mkApproval('appr-f', { status: 'approved' as const, decided_by: 'li' }), // 空=全量放行，无 Tag
      ],
      total: 2,
    };
    vi.mocked(listApprovals).mockResolvedValue(decided);
    render(<AntApp><ApprovalsView /></AntApp>);
    expect(await screen.findByText('appr-p')).toBeTruthy();
    fireEvent.click(screen.getByText('表格'));
    expect(await screen.findByText(/部分放行：第 1、3 步/)).toBeTruthy();
    expect(screen.getAllByText(/部分放行：第 1、3 步/).length).toBe(1);
  });

});

describe('M2d：审批失败面独立成框（三态组件）', () => {
  afterEach(() => {
    cleanup();
    vi.mocked(listApprovals).mockReset();
    vi.mocked(listApprovals).mockResolvedValue(pendingTwo);
  });

  it('首载失败渲染 ErrorState（可重试），成功后表格回位', async () => {
    vi.mocked(listApprovals).mockRejectedValueOnce(new Error('网关 502'));
    vi.mocked(listApprovals).mockResolvedValue(pendingTwo);
    render(<AntApp><ApprovalsView /></AntApp>);
    expect(await screen.findByText('审批单加载失败')).toBeTruthy();
    // 错误正文与 toast 各一处（ErrorState 独立成框 + 轮询失败提示）
    expect(screen.getAllByText('网关 502').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }));
    await waitFor(() => expect(screen.queryByText('审批单加载失败')).toBeNull());
    expect(await screen.findByText('appr-a')).toBeTruthy();
  });
});

describe('M2d 多卡视图（视觉/多卡片）', () => {
  beforeAll(() => {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
      dispatchEvent() { return false; },
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    cleanup();
    vi.mocked(listApprovals).mockReset();
    vi.mocked(listApprovals).mockResolvedValue(pendingTwo);
  });

  it('切卡片：风险色条（data-risk）+ 方案摘要 + 展开处置内嵌 ApprovalCard', async () => {
    vi.mocked(listApprovals).mockResolvedValue(pendingMixed);
    render(<AntApp><ApprovalsView /></AntApp>);
    await screen.findByText('appr-low');
    fireEvent.click(screen.getByText('卡片'));
    const grid = document.querySelector('.approval-card-grid') as HTMLElement;
    expect(grid).toBeTruthy();
    expect(grid.querySelectorAll('.approval-card')).toHaveLength(2);
    expect(grid.querySelector('.approval-card[data-risk="high"]')).toBeTruthy();
    expect(grid.textContent).toContain('重启占用异常的 java 进程');
    fireEvent.click(screen.getAllByRole('button', { name: '展开处置' })[0]);
    expect(screen.getByText('收起处置')).toBeTruthy();
  });

  it('卡片视图空态与表格同文案（三态构造满足）', async () => {
    vi.mocked(listApprovals).mockResolvedValue({ items: [], total: 0 });
    render(<AntApp><ApprovalsView /></AntApp>);
    await screen.findByText('当前没有待审批的高危操作');
    fireEvent.click(screen.getByText('卡片'));
    expect(screen.getByText('当前没有待审批的高危操作')).toBeTruthy();
    expect(document.querySelector('.approval-card-grid')).toBeNull();
  });
});


describe('审批批量操作（逐单复用 decide 端点）', () => {
  beforeAll(() => {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
      dispatchEvent() { return false; },
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    cleanup();
    vi.mocked(decide).mockReset();
    vi.mocked(decide).mockResolvedValue({ status: 'approved' } as never);
    vi.mocked(listApprovals).mockReset();
    vi.mocked(listApprovals).mockResolvedValue(pendingTwo);
  });

  it('选中普通单批量批准 → 逐单调用 decide 并汇总', async () => {
    vi.mocked(listApprovals).mockResolvedValue({
      items: [mkApproval('appr-ok'), mkApproval('appr-l4', { risk_level: 4 })],
      total: 2,
    });
    const { container } = render(<AntApp><ApprovalsView /></AntApp>);
    await screen.findByText('appr-ok');
    fireEvent.click(screen.getByText('表格'));
    await waitFor(() => expect(container.querySelector('.ant-table-tbody tr.ant-table-row')).toBeTruthy());
    const firstRow = container.querySelector('.ant-table-tbody tr.ant-table-row');
    const box = firstRow?.querySelector('input[type="checkbox"]');
    expect(box).toBeTruthy();
    fireEvent.click(box as Element);
    expect(await screen.findByText('已选 1 单')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '批量批准' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认执行' }));
    await waitFor(() => expect(decide).toHaveBeenCalledWith('appr-ok', 'approved', '', '', ''));
    expect(vi.mocked(decide).mock.calls.length).toBe(1);
  });

  it('选中 L4 单时批量批准按钮禁用（须逐单双确认）', async () => {
    vi.mocked(listApprovals).mockResolvedValue({
      items: [mkApproval('appr-l4', { risk_level: 4 })],
      total: 1,
    });
    const { container } = render(<AntApp><ApprovalsView /></AntApp>);
    await screen.findByText('appr-l4');
    fireEvent.click(screen.getByText('表格'));
    await waitFor(() => expect(container.querySelector('.ant-table-tbody input[type="checkbox"]')).toBeTruthy());
    const box = container.querySelector('.ant-table-tbody input[type="checkbox"]');
    expect(box).toBeTruthy();
    fireEvent.click(box as Element);
    expect(await screen.findByText('已选 1 单')).toBeTruthy();
    expect((screen.getByRole('button', { name: '批量批准' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '批量驳回' }) as HTMLButtonElement).disabled).toBe(false);
  });
});
