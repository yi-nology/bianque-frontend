// StateViews 三态组件 + 六站点错误态接入判据（jsdom，批 G2）：
//  ① 三组件渲染契约——EmptyState（BianqueEmpty 插画 + 引导文案）/ ErrorState
//     （ErrorPanel 系视觉 + 重试钮触发 onRetry）/ LoadingState（骨架占位 + 文案）；
//  ② 五 View 各一「reject → ErrorState + 重试钮 / resolve → 数据正常」双向用例：
//     失败必须渲染成错误态而不是空态（六处静默吞错的替换判据——此前失败与空列表
//     不可分辨，ExtApiView 更是失败即 loading 永挂）；
//  ③ TeamsView 专项：逐团队详情部分失败 → 成功行照常渲染 + 失败名单聚合展示
//     （此前 .catch(() => null) 无痕消失）；全失败时不得渲染「还没有团队」引导卡。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

import { EmptyState, ErrorState, LoadingState } from './StateViews';

vi.mock('../../api/webhooks', async (orig) => {
  const actual = await orig<typeof import('../../api/webhooks')>();
  return {
    ...actual,
    listWebhookSources: vi.fn(async () => ({ items: [] })),
    listAlertRoutes: vi.fn(async () => ({ items: [] })),
  };
});

vi.mock('../../api/audit', async (orig) => {
  const actual = await orig<typeof import('../../api/audit')>();
  return {
    ...actual,
    listAuditLogs: vi.fn(async () => ({ items: [] })),
    verifyAuditLog: vi.fn(),
  };
});

vi.mock('../../api/memory', async (orig) => {
  const actual = await orig<typeof import('../../api/memory')>();
  return {
    ...actual,
    listMemoryAtoms: vi.fn(async () => ({ items: [], total: 0 })),
    listMemorySubjects: vi.fn(async () => ({ items: [] })),
  };
});

vi.mock('../../api/teams', async (orig) => {
  const actual = await orig<typeof import('../../api/teams')>();
  return {
    ...actual,
    listTeams: vi.fn(async () => ({ items: [] })),
    myTeams: vi.fn(async () => ({ slugs: [] })),
    getTeam: vi.fn(),
  };
});

// api/extapi **不再 mock**（批 G2 fix，评审 I-1）：probeExtApi 的 reject 形态在旧
// 实现下生产不可达（内部 try/catch 把一切已发生的失败映射成 offline resolve），
// mock reject 是测不出的假形态。现在走真实 probeExtApi + 全局 fetch 桩，从 HTTP
// 层钉「探活挂起也能收敛到错误态」全链路。

// 角色可变（TeamsView 错误态用例走非 admin 本队视图路径）。
const authState = vi.hoisted(() => ({ role: 'admin' as string }));
const authSnapshot = () => ({ identity: 'tester', role: authState.role, refresh: () => {} });
vi.mock('../../store/authStore', () => ({
  // TeamsView 成员列用 useAuthStore.getState().identity 取本人——mock 须带 getState。
  useAuthStore: Object.assign((sel: (s: unknown) => unknown) => sel(authSnapshot()), {
    getState: () => authSnapshot(),
  }),
}));
vi.mock('../../store/workflowsStore', () => ({
  useWorkflowsStore: (sel: (s: unknown) => unknown) => sel({ chains: [] }),
}));

import { WebhooksView } from '../admin/WebhooksView';
import { AuditLogsView } from '../admin/AuditLogsView';
import { TeamsView } from '../admin/TeamsView';
import { ExtApiView } from '../admin/ExtApiView';
import { MemoryView } from '../memory/MemoryView';
import { listAlertRoutes } from '../../api/webhooks';
import { listAuditLogs } from '../../api/audit';
import { listMemorySubjects } from '../../api/memory';
import { getTeam, myTeams } from '../../api/teams';
import { PROBE_TIMEOUT_MS } from '../../api/extapi';
import type { AlertRouteView } from '../../types/api';
import type { AuditLogItemView } from '../../api/audit';
import type { MemorySubjectView } from '../../api/memory';
import type { TeamView } from '../../api/teams';

const ROUTE: AlertRouteView = {
  id: 3,
  name: '磁盘告警',
  severity: 'critical',
  source: 'node_exporter',
  labels: '{"disk":"high"}',
  chain: 'ops',
  team_id: '',
  enabled: true,
  origin: 'user',
  created_by: 'admin',
  created_at: '2026-11-11T00:00:00Z',
  updated_at: '2026-11-11T00:00:00Z',
};

const AUDIT_ROWS: AuditLogItemView[] = [
  {
    id: 2, ts: '2026-10-10T09:00:00Z', actor: 'admin', role: '', action: 'team.create',
    resource_type: 'team', resource_id: 't1', ip: '10.0.0.1',
    detail: '{"name":"平台组"}', prev_hash: '00'.repeat(32), hash: 'aa'.repeat(32),
  },
];

const SUBJECTS: MemorySubjectView[] = [
  { subject_kind: 'host', subject: 'node-1', active: 2, needs_review: 1, total: 3, updated_at: '2026-09-30T00:00:00+08:00' },
];

const TEAM = (slug: string): TeamView => ({
  slug,
  name: slug === 'alpha' ? '甲队' : slug,
  created_by: 'tester',
  created_at: '2026-11-01T00:00:00Z',
  members: [],
  owners: ['tester'],
  member_rows: [{ username: 'tester', role: 'owner' }],
});

// antd 两字按钮文案会被自动插空格（「重 试」），可访问名匹配用正则容住。
const retryBtn = () => screen.getByRole('button', { name: /重\s*试/ });

describe('StateViews 三态组件契约', () => {
  afterEach(() => cleanup());

  it('EmptyState：插画 + 标题 + 引导文案', () => {
    const { container } = render(<EmptyState title="暂无锚点" hint="事实卡收录后在此沉淀" />);
    expect(screen.getByText('暂无锚点')).toBeTruthy();
    expect(screen.getByText('事实卡收录后在此沉淀')).toBeTruthy();
    expect(container.querySelector('svg')).toBeTruthy(); // BianqueEmpty 插画在位
  });

  it('ErrorState：alert 形态（标题+错误正文），重试钮触发 onRetry', () => {
    const onRetry = vi.fn();
    render(<ErrorState title="列表加载失败" error={new Error('后端 503')} onRetry={onRetry} />);
    expect(screen.getByRole('alert').textContent).toContain('列表加载失败');
    expect(screen.getByRole('alert').textContent).toContain('后端 503');
    fireEvent.click(retryBtn());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('LoadingState：骨架占位 + 文案', () => {
    const { container } = render(<LoadingState rows={2} label="探测中…" />);
    expect(screen.getByText('探测中…')).toBeTruthy();
    expect(container.querySelector('.ant-skeleton')).toBeTruthy();
  });
});

describe('WebhooksView 告警路由错误态', () => {
  afterEach(() => {
    cleanup();
    vi.resetAllMocks(); // reset 而非 clear：clear 不清 Once 队列，未消费的会泄入下一测试
    authState.role = 'admin';
  });

  it('listAlertRoutes reject → 路由卡渲染错误态（不再是空态静默），重试恢复后路由行渲染', async () => {
    vi.mocked(listAlertRoutes).mockRejectedValueOnce(new Error('503 旧实例'));
    render(<AntApp><WebhooksView /></AntApp>);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('告警路由加载失败');
    expect(alert.textContent).toContain('503 旧实例');
    vi.mocked(listAlertRoutes).mockResolvedValueOnce({ items: [ROUTE] });
    fireEvent.click(retryBtn());
    expect(await screen.findByText('磁盘告警')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('listAlertRoutes resolve → 路由行渲染且无错误态', async () => {
    vi.mocked(listAlertRoutes).mockResolvedValueOnce({ items: [ROUTE] });
    render(<AntApp><WebhooksView /></AntApp>);
    expect(await screen.findByText('磁盘告警')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('AuditLogsView 错误态', () => {
  afterEach(() => {
    cleanup();
    vi.resetAllMocks(); // reset 而非 clear：clear 不清 Once 队列，未消费的会泄入下一测试
  });

  it('listAuditLogs reject → 错误态替代空表（不得出现「暂无审计记录」空态），重试恢复', async () => {
    vi.mocked(listAuditLogs).mockRejectedValueOnce(new Error('db down'));
    render(<AntApp><AuditLogsView /></AntApp>);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('审计日志加载失败');
    expect(alert.textContent).toContain('db down');
    expect(screen.queryByText(/暂无审计记录/)).toBeNull(); // 失败≠空列表：空态文案不得出现
    vi.mocked(listAuditLogs).mockResolvedValueOnce({ items: AUDIT_ROWS });
    fireEvent.click(retryBtn());
    expect(await screen.findByText('team.create')).toBeTruthy();
  });

  it('listAuditLogs resolve → 审计行渲染且无错误态', async () => {
    vi.mocked(listAuditLogs).mockResolvedValueOnce({ items: AUDIT_ROWS });
    render(<AntApp><AuditLogsView /></AntApp>);
    expect(await screen.findByText('team.create')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('MemoryView 锚点聚合错误态', () => {
  afterEach(() => {
    cleanup();
    vi.resetAllMocks(); // reset 而非 clear：clear 不清 Once 队列，未消费的会泄入下一测试
    authState.role = 'admin';
  });

  it('listMemorySubjects reject → 锚点卡渲染错误态（不再是空白静默），重试恢复', async () => {
    vi.mocked(listMemorySubjects).mockRejectedValueOnce(new Error('boom'));
    render(<AntApp><MemoryView /></AntApp>);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('锚点聚合加载失败');
    expect(alert.textContent).toContain('boom');
    vi.mocked(listMemorySubjects).mockResolvedValueOnce({ items: SUBJECTS });
    fireEvent.click(retryBtn());
    expect(await screen.findByText('node-1')).toBeTruthy();
  });

  it('listMemorySubjects resolve → 锚点卡渲染且无错误态', async () => {
    vi.mocked(listMemorySubjects).mockResolvedValueOnce({ items: SUBJECTS });
    render(<AntApp><MemoryView /></AntApp>);
    expect(await screen.findByText('node-1')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('真空列表（resolve 空数组）→ EmptyState 引导（失败与空列表可分辨）', async () => {
    render(<AntApp><MemoryView /></AntApp>);
    expect(await screen.findByText('暂无锚点')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('TeamsView 部分失败聚合', () => {
  beforeEach(() => {
    authState.role = 'user'; // 错误态用例全走非 admin 本队视图路径（admin 无逐团队失败面）
  });
  afterEach(() => {
    cleanup();
    vi.resetAllMocks(); // reset 而非 clear：clear 不清 Once 队列，未消费的会泄入下一测试
    authState.role = 'user';
  });

  it('getTeam 部分失败 → 成功行照常渲染 + 失败名单聚合块（不再无痕消失），重试恢复', async () => {
    vi.mocked(myTeams).mockResolvedValueOnce({ slugs: ['alpha', 'beta'] });
    vi.mocked(getTeam).mockResolvedValueOnce(TEAM('alpha'));
    vi.mocked(getTeam).mockRejectedValueOnce(new Error('beta 500'));
    render(<AntApp><TeamsView /></AntApp>);
    expect(await screen.findByText('甲队')).toBeTruthy(); // 成功行不陪葬
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('团队详情加载失败');
    expect(alert.textContent).toContain('beta');
    // 重试：全量成功 → 失败块消失，两行齐渲染
    vi.mocked(myTeams).mockResolvedValueOnce({ slugs: ['alpha', 'beta'] });
    vi.mocked(getTeam).mockResolvedValueOnce(TEAM('alpha'));
    vi.mocked(getTeam).mockResolvedValueOnce(TEAM('beta'));
    fireEvent.click(retryBtn());
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    // 'beta' 同现于 slug 列与名称列（名称=slug 回退）——多匹配即恢复成功
    expect(screen.getAllByText('beta').length).toBeGreaterThanOrEqual(1);
  });

  it('getTeam 全失败 → 错误态替代「还没有团队」引导卡（失败≠没团队）', async () => {
    vi.mocked(myTeams).mockResolvedValueOnce({ slugs: ['beta'] });
    vi.mocked(getTeam).mockRejectedValueOnce(new Error('beta 500'));
    render(<AntApp><TeamsView /></AntApp>);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('beta');
    expect(screen.queryByText(/你还没有加入任何团队/)).toBeNull();
  });

  it('全部成功 → 无错误态', async () => {
    vi.mocked(myTeams).mockResolvedValueOnce({ slugs: ['alpha'] });
    vi.mocked(getTeam).mockResolvedValueOnce(TEAM('alpha'));
    render(<AntApp><TeamsView /></AntApp>);
    expect(await screen.findByText('甲队')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('ExtApiView 探活错误态', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetAllMocks(); // reset 而非 clear：clear 不清 Once 队列，未消费的会泄入下一测试
  });

  // 挂起形态的 fetch 桩（真 fetch 语义：signal 中止即 reject AbortError）——只 mock
  // 一个永不 settle 的 promise 连超时闸都救不了（abort 打不进不读 signal 的假 fetch）。
  const stubHangingFetch = () => {
    vi.stubGlobal(
      'fetch',
      ((_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('This operation was aborted');
            err.name = 'AbortError';
            reject(err);
          });
        })) as unknown as typeof fetch,
    );
  };

  // ⚠️ 本页有静态 info Alert（接入向导提示）同为 role=alert ⇒ 断言走文本不走 alert 角色。
  it('fetch 挂起 → 超时闸触发（fake timers 推 8s）→ loading 结束 + 错误态 + 重试恢复「已开启」', async () => {
    stubHangingFetch();
    vi.useFakeTimers();
    render(<AntApp><ExtApiView /></AntApp>);
    expect(screen.getByText('探测中…')).toBeTruthy(); // 探测期占位在位
    await vi.advanceTimersByTimeAsync(PROBE_TIMEOUT_MS); // 推到超时闸：abort → reject → 错误态
    vi.useRealTimers(); // 放回真时钟：testing-library 的等待 interval 走真 setTimeout
    expect(await screen.findByText('探活失败')).toBeTruthy(); // ErrorState 标题
    expect(screen.getByText(`探活超时（${PROBE_TIMEOUT_MS / 1000}s 无响应）`)).toBeTruthy(); // 可读正文不吞
    expect(screen.queryByText('探测中…')).toBeNull(); // loading 必须结束（永挂根因=fetch 不 settle）
    // 重试走通：fetch 正常回包 → 「已开启」
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 200 }));
    fireEvent.click(retryBtn());
    expect(await screen.findByText('已开启')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('探活失败')).toBeNull());
  });

  it('HTTP 404（确证未开）→ 走探活结果面，不进错误态（offline≠错误，向导指引不误触）', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 404 }));
    render(<AntApp><ExtApiView /></AntApp>);
    expect(await screen.findByText('未开启')).toBeTruthy();
    expect(screen.queryByText('探活失败')).toBeNull();
  });

  it('fetch 200 → 「已开启」且无错误态', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 200 }));
    render(<AntApp><ExtApiView /></AntApp>);
    expect(await screen.findByText('已开启')).toBeTruthy();
    expect(screen.queryByText('探活失败')).toBeNull();
  });
});
