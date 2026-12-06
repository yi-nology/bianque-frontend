// 工作流运行 Tab：跨工作流统一运行视图（手动 / 定时 / 告警路由全部触发来源）。
//
// 2026-12 对标 LoopForge 运行记录页重构（design.md「运行记录列表 / 节点当前活动」）：
// - 列表从 antd Table 换成「一体化面板」：无列头网格行，状态徽标统一带呼吸灯，
//   标题区承载工作流 slug + 目标 + 时间，用量与操作收在右侧；行内点击进详情。
// - 面板头给成功率和累计 Token 两个指标（只受工作流筛选影响），筛选标签带计数。
// - 窄屏 ≤860px 只保留图标/标题/状态；操作在 hover / focus-within 时显形。
// 数据面零变化：getChainRuns(空 slug) + 定时触发簿记段语义保持批一百七十四/一百七十七。

import { App as AntApp, Button, Checkbox, Empty, Input, Pagination, Segmented, Select, Spin, Table, Tag, Tooltip, Typography } from 'antd';
import { ApartmentOutlined, HistoryOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import * as chainsApi from '../../api/chains';
import * as autoApi from '../../api/automations';
import { cancelSession } from '../../api/sessions';
import type { AutomationRunView, AutomationView, ChainRunView } from '../../types/api';
import { useAssetNav } from '../../store/assetNavStore';
import { StatusBadge } from '../shared/StatusBadge';
import { BianqueEmpty } from '../shared/BianqueEmpty';
import { errMsg } from '../../api/client';
import { fmtDateTime } from '../../utils/datetime';
import { costLabel, formatTokens } from '../../utils/usage';
import { RUN_STATUS_TAG } from '../../utils/vocab';
import { sourceTagOf } from '../../utils/workflowTriggers';
import { ChainTopologyDrawer } from '../chains/ChainTopologyDrawer';
import { RunDetailDrawer, type RunLike } from './RunDetailDrawer';

// 簿记异常态（触发失败/重叠跳过——没建成会话的拍；run_pending 是进行中不算异常）。
const BOOKKEEPING_ABNORMAL = new Set(['skipped_overlap', 'failed_enqueue']);

export type RunFilter =
  | 'all'
  | 'queued'
  | 'running'
  | 'waiting'
  | 'paused'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

// 状态组 → 服务端 status 值（多值用逗号；'' 表示不筛）。
// 运行记录页对齐 LoopForge 的 8 标签：排队(created)/运行中/待审批/已暂停/已完成/失败/已取消。
export const FILTER_STATUSES: Record<Exclude<RunFilter, 'all'>, string[]> = {
  queued: ['created'],
  running: ['running'],
  waiting: ['waiting_approval'],
  paused: ['paused'],
  succeeded: ['succeeded'],
  failed: ['failed', 'timed_out'],
  cancelled: ['cancelled'],
};

export const FILTER_LABELS: Record<RunFilter, string> = {
  all: '全部',
  queued: '排队',
  running: '运行中',
  waiting: '待审批',
  paused: '已暂停',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

const TERMINAL = new Set(['succeeded', 'failed', 'timed_out', 'cancelled']);
const CANCELLABLE = new Set(['created', 'running', 'waiting_approval', 'paused']);

// runMatchesFilter 状态组判定（客户端纯函数：单测/本地筛选用；主列表走服务端过滤）。
export function runMatchesFilter(r: ChainRunView, f: RunFilter): boolean {
  if (f === 'all') return true;
  return FILTER_STATUSES[f]?.includes(r.status) ?? false;
}

// filterChainRuns 主表筛选（纯）：状态组 + 工作流 + 搜索词三维；'' 表示不筛。
export function filterChainRuns(runs: ChainRunView[], status: RunFilter, chain: string, query = ''): ChainRunView[] {
  const q = query.trim().toLowerCase();
  return runs.filter((r) => {
    if (!runMatchesFilter(r, status)) return false;
    if (chain !== '' && r.pinned_expert !== chain) return false;
    if (!q) return true;
    const hay = `${r.title} ${r.case_id} ${r.pinned_expert} ${r.host}`.toLowerCase();
    return hay.includes(q);
  });
}

// chainOptionsOf 工作流筛选项（纯）：从运行行提取去重排序的 pinned_expert。
export function chainOptionsOf(runs: ChainRunView[]): { value: string; label: string }[] {
  const set = new Set<string>();
  for (const r of runs) if (r.pinned_expert) set.add(r.pinned_expert);
  return [...set].sort().map((v) => ({ value: v, label: v }));
}

// runMetrics 面板头指标（纯）：成功率只算终态；Token 累计含运行中。
export function runMetrics(runs: ChainRunView[]): { rate: string; tokens: number } {
  const terminal = runs.filter((r) => TERMINAL.has(r.status));
  const ok = terminal.filter((r) => r.status === 'succeeded').length;
  return {
    rate: terminal.length > 0 ? `${Math.round((ok / terminal.length) * 100)}%` : '—',
    tokens: runs.reduce((n, r) => n + r.prompt_tokens + r.completion_tokens, 0),
  };
}

// runCostText 行右用量（token + 成本口径；无调用留空）。
export function runCostText(r: ChainRunView): string {
  if (!r.llm_calls) return '';
  const tok = `${formatTokens(r.prompt_tokens + r.completion_tokens)} tok`;
  const cost = costLabel(r.cost_usd, r.cost_status);
  return cost ? `${tok} · ${cost}` : tok;
}

export function WorkflowRunsTab() {
  const { message, modal } = AntApp.useApp();
  const openSession = useAssetNav((s) => s.openSession);
  const [runs, setRuns] = useState<ChainRunView[]>([]);
  const [total, setTotal] = useState(0);
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({});
  const [automations, setAutomations] = useState<AutomationView[]>([]);
  const [bookkeeping, setBookkeeping] = useState<AutomationRunView[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<RunFilter>('all');
  const [chainFilter, setChainFilter] = useState('');
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [page, setPage] = useState(1);
  // 运行中自动刷新（批618）：只在本页有 running 行时每 12s 静默刷新（不闪 loading）。
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [topoFor, setTopoFor] = useState<{ slug: string; sessionId: string } | null>(null);
  // 运行详情抽屉（frontend #6）：节点级状态/重跑；数据面=会话 + chain_node 事件。
  const [detailRun, setDetailRun] = useState<RunLike | null>(null);
  // 工作流筛选项来自模板目录（服务端分页后不能再从「当前页」提取，否则选项会随页漂移）。
  const [chainOptions, setChainOptions] = useState<{ value: string; label: string }[]>([]);
  const [cancelBusy, setCancelBusy] = useState<string | null>(null);
  const PAGE_SIZE = 20;

  const load = useCallback(
    (silent = false) => {
      if (!silent) setLoading(true);
      const status = statusFilter === 'all' ? '' : (FILTER_STATUSES[statusFilter] ?? []).join(',');
      void Promise.all([
        chainsApi.getChainRuns(chainFilter, PAGE_SIZE, (page - 1) * PAGE_SIZE, status, appliedQuery),
        autoApi.listAutomations().catch(() => ({ automations: [] as AutomationView[] })),
        autoApi.listAutomationRuns('', 50).catch(() => ({ runs: [] as AutomationRunView[] })),
      ])
        .then(([r, a, b]) => {
          setRuns(r.runs ?? []);
          setTotal(r.total ?? 0);
          setStatusCounts(r.status_counts ?? {});
          setAutomations(a.automations ?? []);
          setBookkeeping(b.runs ?? []);
        })
        .catch((e) => message.error(errMsg(e, '运行记录加载失败')))
        .finally(() => {
          if (!silent) setLoading(false);
        });
    },
    [message, statusFilter, chainFilter, page, appliedQuery],
  );
  const refetch = useCallback(() => load(false), [load]);
  const silentRefetch = useCallback(() => load(true), [load]);

  useEffect(() => {
    refetch();
  }, [refetch]);

  // 搜索防抖 300ms：输入即请求会把每次击键都打到服务端；防抖后分页回第一页。
  useEffect(() => {
    const t = setTimeout(() => {
      setAppliedQuery(query.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  // 状态/工作流筛选变化回第一页（避免落在空页）。
  useEffect(() => {
    setPage(1);
  }, [statusFilter, chainFilter]);

  // 总数收缩（取消/删除/筛选后）时把页码夹回最后一页，避免停在「有总数但本页空」。
  useEffect(() => {
    const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (page > lastPage) setPage(lastPage);
  }, [total, page]);

  // 工作流选项：模板目录一次拉取 + 当前页出现的 slug 兜底（模板已删但历史运行仍在）。
  useEffect(() => {
    chainsApi
      .listChains()
      .then((r) => setChainOptions(r.chains.map((c) => ({ value: c.slug, label: c.name || c.slug }))))
      .catch(() => undefined);
  }, []);
  const chainOptionsMerged = useMemo(() => {
    const m = new Map(chainOptions.map((o) => [o.value, o.label]));
    for (const r of runs) if (r.pinned_expert && !m.has(r.pinned_expert)) m.set(r.pinned_expert, r.pinned_expert);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([value, label]) => ({ value, label }));
  }, [chainOptions, runs]);

  // 轻轮询：筛选结果里仍有排队/运行/暂停行且开关开时才起 interval。
  const hasRunning =
    (statusCounts.running ?? 0) + (statusCounts.created ?? 0) + (statusCounts.paused ?? 0) > 0;
  useEffect(() => {
    if (!autoRefresh || !hasRunning) return;
    const t = setInterval(() => silentRefetch(), 12000);
    return () => clearInterval(t);
  }, [autoRefresh, hasRunning, silentRefetch]);

  const titleOf = useMemo(() => {
    const m = new Map(automations.map((a) => [a.id, a.title]));
    return (id: string) => m.get(id) ?? id;
  }, [automations]);

  const abnormal = bookkeeping.filter((r) => BOOKKEEPING_ABNORMAL.has(r.status));
  // 指标口径（服务端分页后）：
  //   成功率 = 当前 slug+搜索范围的全量终态计数（不受状态筛选影响，与 LoopForge 同口径）；
  //   Token = 当前页累计（跨页求和需要后端聚合，面板明确标注「本页」不冒充全量）。
  const terminalCount =
    (statusCounts.succeeded ?? 0) +
    (statusCounts.failed ?? 0) +
    (statusCounts.timed_out ?? 0) +
    (statusCounts.cancelled ?? 0);
  const successRate =
    terminalCount > 0 ? `${Math.round(((statusCounts.succeeded ?? 0) / terminalCount) * 100)}%` : '—';
  const pageTokens = useMemo(
    () => runs.reduce((n, r) => n + r.prompt_tokens + r.completion_tokens, 0),
    [runs],
  );
  const totalAll = useMemo(() => Object.values(statusCounts).reduce((a, b) => a + b, 0), [statusCounts]);
  const countOf = useCallback(
    (f: RunFilter): number =>
      f === 'all' ? totalAll : (FILTER_STATUSES[f] ?? []).reduce((n, s) => n + (statusCounts[s] ?? 0), 0),
    [statusCounts, totalAll],
  );

  const openDetail = (r: ChainRunView) => setDetailRun(r);

  // 取消运行（复用会话取消端点：协作式中止当前编排；终态行不显示入口）。
  const doCancel = (r: ChainRunView) => {
    modal.confirm({
      title: '取消这次运行？',
      content: `「${r.title || r.case_id}」将协作中止当前编排（已执行的只读步骤不受影响）。`,
      okText: '取消运行',
      okButtonProps: { danger: true },
      cancelText: '返回',
      onOk: async () => {
        setCancelBusy(r.session_id);
        try {
          await cancelSession(r.session_id);
          message.success('已请求取消运行');
          silentRefetch();
        } catch (e) {
          message.error(errMsg(e, '取消失败'));
        } finally {
          setCancelBusy(null);
        }
      },
    });
  };

  return (
    <div className="runs-panel" style={{ padding: 16, overflowY: 'auto', flex: 1 }}>
      <Spin spinning={loading}>
        <section className="runs-card" aria-label="运行记录">
          <header className="runs-head">
            <div className="runs-head-main">
              <div className="runs-head-titles">
                <h2 className="runs-head-title">运行记录</h2>
                <span className="runs-head-sub">全部工作流的运行（含手动 / 定时 / 告警路由触发）</span>
              </div>
              <Tooltip title="有运行中记录时每 12s 静默刷新；列表不自动翻页">
                <span className="runs-live" data-live={hasRunning ? '1' : '0'}>
                  {hasRunning ? <span className="bq-lamp" aria-hidden /> : null}
                  {hasRunning ? '有运行中的会话' : '全部静止'}
                </span>
              </Tooltip>
            </div>
            <div className="runs-head-side">
              <div className="runs-metric">
                <span className="runs-metric-label">成功率</span>
                <span className="runs-metric-value">{successRate}</span>
              </div>
              <div className="runs-metric">
                <span className="runs-metric-label">本页 Token</span>
                <span className="runs-metric-value">{formatTokens(pageTokens)}</span>
              </div>
              <Button aria-label="刷新运行记录" icon={<ReloadOutlined />} onClick={refetch} />
            </div>
          </header>

          <div className="runs-filter">
            <div className="runs-filter-status">
              <Segmented
                size="small"
                value={statusFilter}
                onChange={(v) => setStatusFilter(v as RunFilter)}
                options={(Object.keys(FILTER_LABELS) as RunFilter[]).map((f) => ({
                  label: `${FILTER_LABELS[f]} ${countOf(f)}`,
                  value: f,
                }))}
              />
            </div>
            <Input
              allowClear
              size="small"
              prefix={<SearchOutlined />}
              placeholder="搜索标题 / 会话 / 工作流"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ width: 220 }}
            />
            <Select
              size="small"
              style={{ width: 200 }}
              allowClear
              showSearch
              placeholder="全部工作流"
              value={chainFilter || undefined}
              options={chainOptionsMerged}
              onChange={(v) => setChainFilter(v ?? '')}
            />
            <Checkbox checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)}>
              自动刷新
            </Checkbox>
          </div>

          {runs.length === 0 ? (
            <div className="runs-empty">
              <BianqueEmpty size="compact" />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {total === 0 && statusFilter === 'all' && chainFilter === '' && appliedQuery === ''
                  ? '还没有运行记录——手动运行 / 定时触发 / 告警路由触发的工作流会话会出现在这里'
                  : '当前筛选没有匹配的运行记录，试试清空搜索或切换状态'}
              </Typography.Text>
            </div>
          ) : (
            <div className="runs-list" role="list">
              {runs.map((r) => {
                const src = sourceTagOf(r.source);
                const tip = src.kind === 'automation' && src.ref ? `定时任务：${titleOf(src.ref)}` : src.ref ? `操作者：${src.ref}` : '';
                return (
                  <div
                    key={r.session_id}
                    className="run-row"
                    role="button"
                    tabIndex={0}
                    onClick={() => openDetail(r)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openDetail(r);
                      }
                    }}
                  >
                    <span className="run-glyph" aria-hidden>
                      <ApartmentOutlined />
                    </span>
                    <div className="run-main">
                      <div className="run-title" title={r.title || r.case_id}>
                        {r.title || r.case_id}
                      </div>
                      <div className="run-meta">
                        <code>{r.pinned_expert || '未绑定工作流'}</code>
                        <span>·</span>
                        <span>{r.host || '本机'}</span>
                        <span>·</span>
                        <span>{fmtDateTime(r.updated_at)}</span>
                        {src.label ? (
                          <>
                            <span>·</span>
                            <Tooltip title={tip}>
                              <Tag color={src.color} className="run-source">
                                {src.label}
                              </Tag>
                            </Tooltip>
                          </>
                        ) : null}
                      </div>
                    </div>
                    <StatusBadge status={r.status} />
                    <span className="run-usage">{runCostText(r) || '—'}</span>
                    <div className="run-actions" onClick={(e) => e.stopPropagation()}>
                      <Button size="small" type="link" onClick={() => openDetail(r)}>
                        详情
                      </Button>
                      {r.pinned_expert ? (
                        <Tooltip title="节点拓扑">
                          <Button
                            size="small"
                            type="text"
                            aria-label="节点拓扑"
                            icon={<ApartmentOutlined />}
                            onClick={() => setTopoFor({ slug: r.pinned_expert, sessionId: r.session_id })}
                          />
                        </Tooltip>
                      ) : null}
                      {CANCELLABLE.has(r.status) ? (
                        <Button
                          size="small"
                          type="link"
                          danger
                          loading={cancelBusy === r.session_id}
                          onClick={() => doCancel(r)}
                        >
                          取消
                        </Button>
                      ) : null}
                      <Button size="small" type="link" onClick={() => openSession(r.session_id)}>
                        打开
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <footer className="runs-foot">
            <span>共 {total} 条</span>
            <Pagination
              size="small"
              current={page}
              pageSize={PAGE_SIZE}
              total={total}
              showSizeChanger={false}
              onChange={setPage}
            />
          </footer>
        </section>

        {abnormal.length > 0 && (
          <section className="runs-card" style={{ marginTop: 12 }} aria-label="定时触发簿记">
            <header className="runs-head">
              <div className="runs-head-main">
                <HistoryOutlined />
                <b>定时触发簿记</b>
                <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                  到点但未建成会话的拍（重叠跳过 / 触发失败）——正常拍在各规则的「历史」里
                </Typography.Text>
              </div>
            </header>
            <Table<AutomationRunView>
              rowKey="id"
              size="small"
              locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} /> }}
              dataSource={abnormal}
              pagination={false}
              columns={[
                { title: '规则', render: (_, r) => <Typography.Text style={{ fontSize: 12 }}>{titleOf(r.automation_id)}</Typography.Text> },
                {
                  title: '状态',
                  width: 110,
                  render: (_, r) => {
                    const m = RUN_STATUS_TAG[r.status];
                    return m ? <Tag color={m.color}>{m.label}</Tag> : <Tag>{r.status}</Tag>;
                  },
                },
                { title: '时间', width: 165, dataIndex: 'created_at', render: (v: string) => fmtDateTime(v) },
                { title: '说明', dataIndex: 'error', ellipsis: true, render: (v: string) => v || '-' },
              ]}
            />
          </section>
        )}
      </Spin>

      <ChainTopologyDrawer
        open={!!topoFor}
        slug={topoFor?.slug ?? ''}
        sessionId={topoFor?.sessionId ?? ''}
        onClose={() => setTopoFor(null)}
      />
      <RunDetailDrawer open={!!detailRun} run={detailRun} onClose={() => setDetailRun(null)} />
    </div>
  );
}