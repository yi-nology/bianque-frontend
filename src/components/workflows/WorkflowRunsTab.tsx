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

export type RunFilter = 'all' | 'running' | 'waiting' | 'failed';

const RUNNING = new Set(['running', 'paused']);
const WAITING = new Set(['waiting_approval']);
const FAILED = new Set(['failed', 'timed_out']);
const TERMINAL = new Set(['succeeded', 'failed', 'timed_out', 'cancelled']);

// runMatchesFilter 状态组判定（LoopForge 运行列表同款分组：进行中/待确认/失败）。
export function runMatchesFilter(r: ChainRunView, f: RunFilter): boolean {
  switch (f) {
    case 'running':
      return RUNNING.has(r.status);
    case 'waiting':
      return WAITING.has(r.status);
    case 'failed':
      return FAILED.has(r.status);
    default:
      return true;
  }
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
  const { message } = AntApp.useApp();
  const openSession = useAssetNav((s) => s.openSession);
  const [runs, setRuns] = useState<ChainRunView[]>([]);
  const [automations, setAutomations] = useState<AutomationView[]>([]);
  const [bookkeeping, setBookkeeping] = useState<AutomationRunView[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<RunFilter>('all');
  const [chainFilter, setChainFilter] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  // 运行中自动刷新（批618）：只在本页有 running 行时每 12s 静默刷新（不闪 loading）。
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [topoFor, setTopoFor] = useState<{ slug: string; sessionId: string } | null>(null);
  // 运行详情抽屉（frontend #6）：节点级状态/重跑；数据面=会话 + chain_node 事件。
  const [detailRun, setDetailRun] = useState<RunLike | null>(null);

  const load = useCallback(
    (silent = false) => {
      if (!silent) setLoading(true);
      void Promise.all([
        chainsApi.getChainRuns('', 50),
        autoApi.listAutomations().catch(() => ({ automations: [] as AutomationView[] })),
        autoApi.listAutomationRuns('', 50).catch(() => ({ runs: [] as AutomationRunView[] })),
      ])
        .then(([r, a, b]) => {
          setRuns(r.runs ?? []);
          setAutomations(a.automations ?? []);
          setBookkeeping(b.runs ?? []);
        })
        .catch((e) => message.error(errMsg(e, '运行记录加载失败')))
        .finally(() => {
          if (!silent) setLoading(false);
        });
    },
    [message],
  );
  const refetch = useCallback(() => load(false), [load]);
  const silentRefetch = useCallback(() => load(true), [load]);

  useEffect(() => {
    refetch();
  }, [refetch]);

  // 轻轮询：有运行中行且开关开时才起 interval（空转页面不打扰后端）。
  const hasRunning = runs.some((r) => RUNNING.has(r.status));
  useEffect(() => {
    if (!autoRefresh || !hasRunning) return;
    const t = setInterval(() => silentRefetch(), 12000);
    return () => clearInterval(t);
  }, [autoRefresh, hasRunning, silentRefetch]);

  // 筛选变化回第一页（避免落在空页）。
  useEffect(() => {
    setPage(1);
  }, [statusFilter, chainFilter, query]);

  const titleOf = useMemo(() => {
    const m = new Map(automations.map((a) => [a.id, a.title]));
    return (id: string) => m.get(id) ?? id;
  }, [automations]);

  const abnormal = bookkeeping.filter((r) => BOOKKEEPING_ABNORMAL.has(r.status));
  const chainOptions = useMemo(() => chainOptionsOf(runs), [runs]);
  // 指标只受工作流筛选影响（LoopForge 同口径：数量受搜索/工作流影响，指标不受状态筛选）。
  const metrics = useMemo(
    () => runMetrics(runs.filter((r) => chainFilter === '' || r.pinned_expert === chainFilter)),
    [runs, chainFilter],
  );
  const filtered = filterChainRuns(runs, statusFilter, chainFilter, query);
  const counts = useMemo(
    () => ({
      all: runs.length,
      running: runs.filter((r) => runMatchesFilter(r, 'running')).length,
      waiting: runs.filter((r) => runMatchesFilter(r, 'waiting')).length,
      failed: runs.filter((r) => runMatchesFilter(r, 'failed')).length,
    }),
    [runs],
  );
  const PAGE_SIZE = 10;
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const openDetail = (r: ChainRunView) => setDetailRun(r);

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
                <span className="runs-metric-value">{metrics.rate}</span>
              </div>
              <div className="runs-metric">
                <span className="runs-metric-label">累计 Token</span>
                <span className="runs-metric-value">{formatTokens(metrics.tokens)}</span>
              </div>
              <Button aria-label="刷新运行记录" icon={<ReloadOutlined />} onClick={refetch} />
            </div>
          </header>

          <div className="runs-filter">
            <Segmented
              size="small"
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as RunFilter)}
              options={[
                { label: `全部 ${counts.all}`, value: 'all' },
                { label: `进行中 ${counts.running}`, value: 'running' },
                { label: `待确认 ${counts.waiting}`, value: 'waiting' },
                { label: `失败 ${counts.failed}`, value: 'failed' },
              ]}
            />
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
              options={chainOptions}
              onChange={(v) => setChainFilter(v ?? '')}
            />
            <Checkbox checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)}>
              自动刷新
            </Checkbox>
          </div>

          {filtered.length === 0 ? (
            <div className="runs-empty">
              <BianqueEmpty size="compact" />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {runs.length === 0
                  ? '还没有运行记录——手动运行 / 定时触发 / 告警路由触发的工作流会话会出现在这里'
                  : '当前筛选没有匹配的运行记录，试试清空搜索或切换状态'}
              </Typography.Text>
            </div>
          ) : (
            <div className="runs-list" role="list">
              {pageRows.map((r) => {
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
            <span>共 {filtered.length} 条</span>
            <Pagination
              size="small"
              current={page}
              pageSize={PAGE_SIZE}
              total={filtered.length}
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