// 运行/节点详情抽屉（frontend #6，对标 LoopForge Run 详情）。
//
// 数据面只用现成两端点：getSession（会话元信息）+ events?format=json（chain_node
// 事件流）。节点 = chain_node 事件按 node_id/path 去重后的最新状态；不新增后端
// 端点，事件有损/非链式运行显式提示（不假装「没有节点=没有执行」）。
import { App as AntApp, Alert, Button, Descriptions, Drawer, Popconfirm, Space, Table, Tag, Tabs, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react'; // React 19：JSX namespace 移出全局（批654 同款）
import { errMsg } from '../../api/client';
import { getSession, listEventsBefore, rerunSessionNode } from '../../api/sessions';
import { useAssetNav } from '../../store/assetNavStore';
import { fmtDateTime } from '../../utils/datetime';
import { costLabel } from '../../utils/usage';
import { StatusBadge } from '../shared/StatusBadge';
import type { SessionDetailView } from '../../types/api';
import type { WireEvent } from '../../types/domain';

export interface RunLike {
  session_id: string;
  title?: string;
  status?: string;
  host?: string;
  prompt_tokens?: number;
  completion_tokens?: number;
  llm_calls?: number;
  cost_usd?: number;
  cost_status?: string;
  updated_at?: string;
  source?: string;
}

interface RunNode {
  id: string;
  type: string;
  status: string;
  at: string;
  extra: Record<string, unknown>;
}

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled', 'timed_out', 'needs_review']);

// 从事件流抽节点快照：同一 node_id/path 以最后一条为准（事件按 id 升序）。
function collectNodes(events: WireEvent[]): RunNode[] {
  const order: string[] = [];
  const byID = new Map<string, RunNode>();
  for (const e of events) {
    if (e.type !== 'chain_node') continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const id = String(p.node_id ?? p.path ?? '');
    if (!id) continue;
    if (!byID.has(id)) order.push(id);
    const { node_id: _n, path: _p, chain: _c, node_type: _t, status: _s, ...rest } = p;
    byID.set(id, {
      id,
      type: String(p.node_type ?? ''),
      status: String(p.status ?? ''),
      at: e.occurred_at,
      extra: rest,
    });
  }
  return order.map((id) => byID.get(id) as RunNode);
}

// eventPreview 轨迹行摘要：优先文本/消息/工具/结果，缺省给类型。
export function eventPreview(e: WireEvent): string {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  const cand = [p.text, p.message, p.prompt, p.tool, p.result, p.error];
  for (const v of cand) {
    if (typeof v === 'string' && v.trim()) return v.replace(/\s+/g, ' ').trim().slice(0, 160);
  }
  return '';
}

export function eventAgent(e: WireEvent): string {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  return typeof p.agent === 'string' ? p.agent : '';
}

function extraText(extra: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(extra)) {
    if (v === null || v === undefined || v === '') continue;
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    parts.push(`${k}=${s.length > 80 ? `${s.slice(0, 80)}…` : s}`);
  }
  return parts.join(' · ');
}

// 事件窗口：长会话一次只取最近 500 条时，chain_node 可能整批落在窗口外（实弹：
// 50 次 LLM 调用的链运行，首屏 500 条全是尾部流式帧 ⇒ 节点表 0 行，被误读成
// 「没执行」）。⇒ 按 before 向前翻页，直到取到会话开头或上限；节点快照按全窗口
// 升序合并（同 node_id 仍取最新）。上限 12 页=6000 条，超出显式标注未加载更早部分。
const PAGE_LIMIT = 500;
const MAX_PAGES = 12;

export async function loadRunEvents(sessionID: string): Promise<{
  events: WireEvent[];
  scanned: number;
  truncated: boolean;
}> {
  let before = Number.MAX_SAFE_INTEGER;
  const all: WireEvent[] = [];
  let reachedStart = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const evs = await listEventsBefore(sessionID, before, PAGE_LIMIT);
    if (evs.length === 0) {
      reachedStart = true;
      break;
    }
    all.push(...evs);
    const min = evs[0]?.id ?? 0; // ListEventsBefore 升序
    if (evs.length < PAGE_LIMIT || min <= 1 || min >= before) {
      // 页未满 / 已到首条 / before 未前移（后端异常或测试桩）⇒ 不再翻页。
      reachedStart = true;
      break;
    }
    before = min;
  }
  all.sort((a, b) => a.id - b.id);
  return { events: all, scanned: all.length, truncated: !reachedStart };
}

export function RunDetailDrawer({
  open,
  run,
  onClose,
}: {
  open: boolean;
  run: RunLike | null;
  onClose: () => void;
}): JSX.Element {
  const { message } = AntApp.useApp();
  const openSession = useAssetNav((s) => s.openSession);
  const [detail, setDetail] = useState<SessionDetailView | null>(null);
  const [nodes, setNodes] = useState<RunNode[]>([]);
  const [events, setEvents] = useState<WireEvent[]>([]);
  const [tab, setTab] = useState('nodes');
  const [scanned, setScanned] = useState(0);
  const [historyTruncated, setHistoryTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [rerunning, setRerunning] = useState('');

  const sid = run?.session_id ?? '';
  const load = useCallback(async () => {
    if (!sid) return;
    setLoading(true);
    setError('');
    try {
      const [d, hist] = await Promise.all([getSession(sid), loadRunEvents(sid)]);
      setDetail(d);
      setNodes(collectNodes(hist.events));
      setEvents(hist.events);
      setScanned(hist.scanned);
      setHistoryTruncated(hist.truncated);
    } catch (e) {
      setError(errMsg(e, '运行详情加载失败'));
    } finally {
      setLoading(false);
    }
  }, [sid]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  // 运行中自动刷新（LoopForge 运行详情同款）：6s 静默拉增量窗口，终态即停。
  useEffect(() => {
    if (!open || !sid) return;
    const st = detail?.session?.status ?? run?.status ?? '';
    if (TERMINAL.has(st)) return;
    const t = setInterval(() => {
      void load();
    }, 6000);
    return () => clearInterval(t);
  }, [open, sid, detail?.session?.status, run?.status, load]);

  const status = detail?.session?.status ?? run?.status ?? '';
  const terminal = TERMINAL.has(status);
  const meta = useMemo(() => {
    const s = detail?.session;
    return {
      title: s?.title || run?.title || sid,
      host: s?.host || run?.host || '本机',
      status: s?.status || run?.status || '',
      tokens: (s?.prompt_tokens ?? run?.prompt_tokens ?? 0) + (s?.completion_tokens ?? run?.completion_tokens ?? 0),
      llmCalls: s?.llm_calls ?? run?.llm_calls ?? 0,
      cost: s?.cost_usd ?? run?.cost_usd ?? 0,
      costStatus: s?.cost_status ?? run?.cost_status ?? '',
      updatedAt: s ? '' : run?.updated_at,
    };
  }, [detail, run, sid]);

  const progress = useMemo(() => {
    const total = nodes.length;
    const done = nodes.filter((n) => n.status === 'succeeded' || n.status === 'skipped').length;
    const running = nodes.filter((n) => n.status === 'running').length;
    return { total, done, running };
  }, [nodes]);

  // 当前活动：最近一条带 agent/文本的事件（running 时扫光，终态不显示）。
  const latestActivity = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      const prev = eventPreview(e);
      const agent = eventAgent(e);
      if (prev || agent) return { agent, text: prev || e.type, at: e.occurred_at };
    }
    return null;
  }, [events]);

  const traceRows = useMemo(() => {
    const rows = events.filter((e) => e.type !== 'text_delta' && e.type !== 'reasoning_delta');
    return rows.slice(-300).reverse();
  }, [events]);

  const rerun = async (nodeID: string) => {
    if (!sid) return;
    setRerunning(nodeID);
    try {
      await rerunSessionNode(sid, nodeID, 'reopen');
      message.success(`已重开节点 ${nodeID} 及下游，正在执行`);
      await load();
    } catch (e) {
      message.error(errMsg(e, '节点重跑失败（仅终态会话可重跑）'));
    } finally {
      setRerunning('');
    }
  };

  const columns: ColumnsType<RunNode> = [
    {
      title: '节点',
      dataIndex: 'id',
      width: 200,
      render: (v: string) => (
        <Typography.Text className="mono" style={{ fontSize: 12 }} ellipsis={{ tooltip: v }}>
          {v}
        </Typography.Text>
      ),
    },
    { title: '类型', dataIndex: 'type', width: 90, render: (v: string) => <Tag>{v || '—'}</Tag> },
    { title: '状态', dataIndex: 'status', width: 110, render: (v: string) => <StatusBadge kind="node" status={v} /> },
    { title: '时间', dataIndex: 'at', width: 150, render: (v: string) => fmtDateTime(v) },
    {
      title: '附加',
      render: (_, r) => {
        const t = extraText(r.extra);
        return t ? (
          <Typography.Text type="secondary" style={{ fontSize: 11 }} ellipsis={{ tooltip: t }}>
            {t}
          </Typography.Text>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        );
      },
    },
    {
      title: '',
      width: 76,
      render: (_, r) =>
        terminal ? (
          <Popconfirm
            title={`重开节点 ${r.id}？`}
            description="复用已完成上游产物，重跑本节点及下游（原结果留痕）"
            okText="重开"
            cancelText="取消"
            onConfirm={() => void rerun(r.id)}
          >
            <Button size="small" type="link" style={{ padding: 0 }} loading={rerunning === r.id}>
              重跑
            </Button>
          </Popconfirm>
        ) : (
          <Tooltip title="会话终态后可重跑节点">
            <Button size="small" type="link" style={{ padding: 0 }} disabled>
              重跑
            </Button>
          </Tooltip>
        ),
    },
  ];

  return (
    <Drawer
      width={760}
      open={open}
      onClose={onClose}
      title={run ? `运行详情 · ${run.session_id}` : '运行详情'}
      extra={
        sid ? (
          <Space size={6}>
            <Button size="small" onClick={() => void load()} loading={loading}>
              刷新
            </Button>
            <Button
              size="small"
              type="primary"
              onClick={() => {
                onClose();
                openSession(sid);
              }}
            >
              打开会话
            </Button>
          </Space>
        ) : null
      }
    >
      {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 12 }} /> : null}
      <div className="run-detail-head">
        <Typography.Text strong ellipsis={{ tooltip: meta.title }}>
          {meta.title}
        </Typography.Text>
        <StatusBadge status={meta.status} />
      </div>
      <Tabs
        size="small"
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'overview',
            label: '概览',
            children: (
              <>
                {meta.status === 'running' && latestActivity ? (
                  <div className="run-activity" role="status" aria-live="polite">
                    <span className="run-activity-dot" aria-hidden />
                    <span className="run-activity-text">
                      {latestActivity.agent ? `${latestActivity.agent} · ` : ''}
                      {latestActivity.text}
                    </span>
                  </div>
                ) : null}
                <Descriptions
                  size="small"
                  column={2}
                  bordered
                  items={[
                    { key: 'title', label: '标题', children: meta.title, span: 2 },
                    { key: 'status', label: '状态', children: <StatusBadge status={meta.status} /> },
                    { key: 'host', label: '目标', children: meta.host },
                    { key: 'llm', label: 'LLM 调用', children: String(meta.llmCalls) },
                    { key: 'tokens', label: 'Tokens', children: String(meta.tokens) },
                    { key: 'cost', label: '成本', children: costLabel(meta.cost, meta.costStatus) || '—' },
                    { key: 'updated', label: '更新时间', children: meta.updatedAt ? fmtDateTime(meta.updatedAt) : '—' },
                  ]}
                />
                {historyTruncated ? (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    事件窗口基于最近 {scanned} 条；更早部分未加载（可打开会话查看完整时间线）。
                  </Typography.Text>
                ) : null}
              </>
            ),
          },
          {
            key: 'nodes',
            label: `节点 ${nodes.length}`,
            children: (
              <>
                <div className="run-detail-nodes-head">
                  <Typography.Title level={5} style={{ margin: 0 }}>
                    节点执行（{nodes.length}）
                  </Typography.Title>
                  {nodes.length > 0 ? (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      完成 {progress.done}/{progress.total}
                      {progress.running > 0 ? ` · 执行中 ${progress.running}` : ''}
                    </Typography.Text>
                  ) : null}
                </div>
                {!loading && nodes.length === 0 ? (
                  <Alert
                    type="info"
                    showIcon
                    message="没有 chain_node 事件"
                    description={
                      historyTruncated
                        ? `已扫描最近 ${scanned} 条事件仍未见节点事件（更早事件未加载）。`
                        : `已扫描全部 ${scanned} 条事件：该运行不是链式执行，或事件总线丢帧。可打开会话查看完整时间线。`
                    }
                  />
                ) : (
                  <Table
                    size="small"
                    rowKey="id"
                    loading={loading}
                    columns={columns}
                    dataSource={nodes}
                    pagination={false}
                    scroll={{ x: 720 }}
                    expandable={{
                      expandedRowRender: (r) => (
                        <pre className="run-node-extra">{Object.keys(r.extra).length ? JSON.stringify(r.extra, null, 2) : '（无附加字段）'}</pre>
                      ),
                    }}
                  />
                )}
              </>
            ),
          },
          {
            key: 'trace',
            label: '轨迹',
            children:
              traceRows.length === 0 ? (
                <Alert type="info" showIcon message="事件窗口内没有可展示的轨迹" description="该运行可能是刚创建，或事件总线丢帧。打开会话可看完整时间线。" />
              ) : (
                <div className="run-trace" role="list">
                  {traceRows.map((e) => {
                    const agent = eventAgent(e);
                    const prev = eventPreview(e);
                    return (
                      <div className="run-trace-row" role="listitem" key={e.id}>
                        <span className="run-trace-time">{fmtDateTime(e.occurred_at)}</span>
                        <span className={`run-trace-type run-trace-type--${e.level || 'info'}`}>{e.type}</span>
                        {agent ? <code className="run-trace-agent">{agent}</code> : null}
                        <span className="run-trace-text" title={prev}>{prev || '—'}</span>
                      </div>
                    );
                  })}
                </div>
              ),
          },
        ]}
      />
    </Drawer>
  );
}