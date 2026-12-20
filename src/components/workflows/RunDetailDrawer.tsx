// 运行/节点详情抽屉（frontend #6，对标 LoopForge Run 详情）。
//
// 数据面只用现成两端点：getSession（会话元信息）+ events?format=json（chain_node
// 事件流）。节点 = chain_node 事件按 node_id/path 去重后的最新状态；不新增后端
// 端点，事件有损/非链式运行显式提示（不假装「没有节点=没有执行」）。
import { App as AntApp, Alert, Button, Checkbox, Descriptions, Drawer, Input, Modal, Popconfirm, Space, Table, Tag, Tabs, Tooltip, Typography } from 'antd';
import { ArrowLeftOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react'; // React 19：JSX namespace 移出全局（批654 同款）
import { errMsg } from '../../api/client';
import { cancelSession, getSession, getSessionNode, listEventsBefore, listSessionNodeEvents, listSessionNodes, pauseSession, replaySession, rerunSessionNode, resumeSession } from '../../api/sessions';
import { useAssetNav } from '../../store/assetNavStore';
import { fmtDateTime } from '../../utils/datetime';
import { copyText } from '../../utils/clipboard';
import { normalizeCharts } from '../../utils/charts';
import { chainSlugOf } from '../../utils/chainRuntime';
import { downloadTrace, type TraceExportRow } from '../../utils/runTraceExport';
import { DownloadOutlined } from '@ant-design/icons';
import { costLabel } from '../../utils/usage';
import { ChartBlock } from '../charts/ChartBlock';
import { ChainTopologyDrawer } from '../chains/ChainTopologyDrawer';
import { StatusBadge } from '../shared/StatusBadge';
import { RunArtifactsTab } from './RunArtifactsTab';
import { RunWorkspaceTab } from './RunWorkspaceTab';
import type { SessionDetailView, SessionNodeView } from '../../types/api';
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
  // 节点检查器补充（bq_chain_node_result）：续跑凭据与「有产物」标记。
  ref?: string;
  hasArtifact?: boolean;
  firstAt?: string; // 节点首条 chain_node 事件时间（耗时起算）
  // 节点级重试（#6 对标 LoopForge attempt）：来自 chain_node_retried 事件。
  retryCount?: number; // 已发生重试次数（attempt-1 的累计）
  maxAttempts?: number; // 最近一次重试声明的上限
  lastError?: string; // 最近一次失败/重试的错误文本（有则显示）
  reworkCount?: number; // 人工退回重跑次数（approval_rework_requested 事件）
  stale?: boolean; // 旧产物（节点被重开待重跑；新结果落库自动清除）
}

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled', 'timed_out', 'needs_review']);

// 从事件流抽节点快照：同一 node_id/path 以最后一条为准（事件按 id 升序）。
// 重试事件先扫一遍：节点表/检查器要显示「重试 N 次 / 上限 M」与最近错误。
function collectNodes(events: WireEvent[]): RunNode[] {
  const retries = new Map<string, { count: number; maxAttempts: number; lastError?: string }>();
  const reworks = new Map<string, number>();
  for (const e of events) {
    if (e.type === 'approval_rework_requested') {
      const p = (e.payload ?? {}) as Record<string, unknown>;
      const id = String(p.target_node ?? '');
      if (id) reworks.set(id, (reworks.get(id) ?? 0) + 1);
      continue;
    }
    if (e.type !== 'chain_node_retried') continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const id = String(p.node_id ?? '');
    if (!id) continue;
    const cur = retries.get(id) ?? { count: 0, maxAttempts: 0 };
    cur.count += 1;
    const max = Number(p.max_attempts ?? 0);
    if (Number.isFinite(max) && max > cur.maxAttempts) cur.maxAttempts = max;
    if (typeof p.error === 'string' && p.error.trim()) cur.lastError = p.error.trim();
    retries.set(id, cur);
  }
  const order: string[] = [];
  const byID = new Map<string, RunNode>();
  for (const e of events) {
    if (e.type !== 'chain_node') continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const id = String(p.node_id ?? p.path ?? '');
    if (!id) continue;
    if (!byID.has(id)) order.push(id);
    const { node_id: _n, path: _p, chain: _c, node_type: _t, status: _s, ...rest } = p;
    const retry = retries.get(id);
    const failedText = typeof rest.error === 'string' ? rest.error.trim() : '';
    byID.set(id, {
      id,
      type: String(p.node_type ?? ''),
      status: String(p.status ?? ''),
      at: e.occurred_at,
      firstAt: byID.get(id)?.firstAt ?? e.occurred_at,
      extra: rest,
      retryCount: retry?.count,
      maxAttempts: retry?.maxAttempts,
      lastError: retry?.lastError || failedText || undefined,
      reworkCount: reworks.get(id),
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

// 节点报告（protocol.Report 线格式）解析：坏 JSON/非对象一律 null，前端给原文兜底，
// 不把畸形报告渲染成「空结论」。纯函数导出供用例直接判。
export interface NodeReport {
  agent_name?: string;
  domain?: string;
  symptom?: string;
  conclusion?: string;
  impact?: string;
  evidence?: Array<{ tool?: string; snippet?: string; interpretation?: string }>;
  recommendation?: { steps?: string[] };
  charts?: unknown; // protocol.ChartSpec[]（原始形状容错；normalizeCharts 归一后 ChartBlock 渲染）
}

export function parseNodeReport(report?: string): NodeReport | null {
  if (!report) return null;
  try {
    const v = JSON.parse(report) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as NodeReport) : null;
  } catch {
    return null;
  }
}

// 节点耗时：首条 chain_node 事件 → 最新事件。单事件节点（无 running 帧）返回空串，
// 不把 0ms 渲染成「耗时 0s」误导（LoopForge 节点检查器同口径：未知显式留白）。
export function nodeDuration(firstAt?: string, at?: string): string {
  if (!firstAt || !at) return '';
  const ms = Date.parse(at) - Date.parse(firstAt);
  if (!Number.isFinite(ms) || ms <= 0) return '';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return s > 0 ? `${m}m${s}s` : `${m}m`;
}

// 节点事件归因（LoopForge 节点日志面的前端近似）：链级事件带 node_id/path 可直接归属；
// agent/text/tool 事件不带节点上下文。按节点自身 chain_node 事件的 id 区间做窗口，
// 把窗口内的过程事件也归给该节点——并行节点会混入，界面显式标注「近似」。
export function nodeScopedEvents(events: WireEvent[], nodeID: string, includeWindow: boolean): WireEvent[] {
  const nodeOf = (e: WireEvent): string => {
    const p = (e.payload ?? {}) as Record<string, unknown>;
    return String(p.node_id ?? p.path ?? '');
  };
  const own = events.filter((e) => nodeOf(e) === nodeID);
  if (!includeWindow || own.length === 0) return own;
  const lo = Math.min(...own.map((e) => e.id));
  const hi = Math.max(...own.map((e) => e.id));
  return events.filter((e) => {
    if (nodeOf(e) === nodeID) return true;
    if (e.id < lo || e.id > hi) return false;
    return e.type !== 'text_delta' && e.type !== 'reasoning_delta';
  });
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
  variant = 'drawer',
}: {
  open: boolean;
  run: RunLike | null;
  onClose: () => void;
  /** P3 双形态：drawer=原抽屉（既有调用方/测试零改动）；page=独立运行详情页（LF run-approval 图对位）。 */
  variant?: 'drawer' | 'page';
}): JSX.Element | null {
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
  // 节点检查器（LoopForge 对标）：选中节点 + 产物全文/错误（404=非产出节点）。
  const [inspect, setInspect] = useState<RunNode | null>(null);
  const [artifact, setArtifact] = useState<SessionNodeView | null>(null);
  const [artifactErr, setArtifactErr] = useState('');
  const [artifactLoading, setArtifactLoading] = useState(false);
  const [nodeWindow, setNodeWindow] = useState(false); // 含生命周期窗口内的过程事件
  // 后端精确区间事件（产物行 event_id_start/end）：有区间时窗口模式走服务端过滤，
  // 无区间（历史产物）回落本地近似窗口——界面明确区分，不冒充精确。
  const [nodeEventPage, setNodeEventPage] = useState<WireEvent[] | null>(null);
  const [nodeEventLoading, setNodeEventLoading] = useState(false);
  const [nodeEventErr, setNodeEventErr] = useState('');
  // 运行操作（#6/#28）：拓扑直达（复用历史事件窗口）+ 暂停/继续/取消。
  const [topoOpen, setTopoOpen] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  // 历史运行回放（#19）：以当前配置重跑源会话首条输入，产出独立新会话。
  const [replayOpen, setReplayOpen] = useState(false);
  const [replayInput, setReplayInput] = useState('');
  const [replaying, setReplaying] = useState(false);

  const sid = run?.session_id ?? '';
  const slug = chainSlugOf({ entry: detail?.session?.entry, pinned_expert: detail?.session?.pinned_expert });
  const load = useCallback(async () => {
    if (!sid) return;
    setLoading(true);
    setError('');
    try {
      const [d, hist, arts] = await Promise.all([
        getSession(sid),
        loadRunEvents(sid),
        // artifact 清单是增强面：老后端/暂时失败不阻断运行详情主数据。
        listSessionNodes(sid).catch(() => null),
      ]);
      const eventNodes = collectNodes(hist.events);
      const byID = new Map((arts?.nodes ?? []).map((a) => [a.node_id, a]));
      const seen = new Set(eventNodes.map((n) => n.id));
      for (const a of arts?.nodes ?? []) {
        if (seen.has(a.node_id)) continue;
        // 事件窗口可能截断：有产物但无 chain_node 事件的节点也补进表（来源=产物表）。
        eventNodes.push({ id: a.node_id, type: '', status: a.status, at: a.updated_at, extra: {}, ref: a.ref, hasArtifact: true, stale: a.stale });
      }
      setDetail(d);
      setNodes(eventNodes.map((n) => {
        const a = byID.get(n.id);
        return a ? { ...n, ref: a.ref, hasArtifact: true, status: n.status || a.status, stale: a.stale } : n;
      }));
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

  // 轨迹导出（LoopForge downloadRunLogs 对齐）：当前窗口内 traceRows → 投影行 → .txt 另存。
  const exportTrace = () => {
    const rows: TraceExportRow[] = traceRows.map((e) => ({
      at: fmtDateTime(e.occurred_at),
      type: e.type,
      level: e.level,
      agent: eventAgent(e),
      text: eventPreview(e),
    }));
    downloadTrace(rows, `bianque-run-${sid || 'run'}-trace.txt`);
  };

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

  // 暂停/继续（协作式：波次边界让行；仅 entry=chain 可暂停）。暂停期间可打开会话
  // 补充上下文（输入入队，恢复后消费）。
  const togglePause = async () => {
    if (!sid) return;
    setPausing(true);
    try {
      if (status === 'paused') {
        await resumeSession(sid);
        message.success('已继续运行');
      } else {
        await pauseSession(sid);
        message.success('已请求暂停：当前波次节点跑完后不再调度下一波');
      }
      await load();
    } catch (e) {
      message.error(errMsg(e, status === 'paused' ? '继续失败' : '暂停失败（仅运行中的工作流可暂停）'));
    } finally {
      setPausing(false);
    }
  };

  const doReplay = async () => {
    if (!sid) return;
    setReplaying(true);
    try {
      const r = await replaySession(sid, replayInput.trim());
      setReplayOpen(false);
      message.success(`已回放为新会话 ${r.session_id}`);
      onClose();
      openSession(r.session_id);
    } catch (e) {
      message.error(errMsg(e, '回放失败'));
    } finally {
      setReplaying(false);
    }
  };

  const doCancel = async () => {
    if (!sid) return;
    setCancelling(true);
    try {
      await cancelSession(sid);
      message.success('已取消运行');
      await load();
    } catch (e) {
      message.error(errMsg(e, '取消失败'));
    } finally {
      setCancelling(false);
    }
  };

  const inspectNode = async (r: RunNode) => {
    setInspect(r);
    setArtifact(null);
    setArtifactErr('');
    if (!sid) return;
    setArtifactLoading(true);
    try {
      setArtifact(await getSessionNode(sid, r.id));
    } catch (e) {
      // 404 是正常形态：condition/approval/notify 等节点不产报告。
      setArtifactErr(errMsg(e, '该节点没有持久产物'));
    } finally {
      setArtifactLoading(false);
    }
  };

  const nodeRange = artifact?.event_id_start && artifact?.event_id_end && artifact.event_id_end >= artifact.event_id_start
    ? { start: artifact.event_id_start, end: artifact.event_id_end }
    : null;

  useEffect(() => {
    if (!inspect || !nodeWindow) {
      setNodeEventPage(null);
      setNodeEventErr('');
      return;
    }
    if (!sid || !nodeRange) return; // 无区间：本地近似窗口兜底
    let cancelled = false;
    setNodeEventLoading(true);
    listSessionNodeEvents(sid, inspect.id, 0, 2000)
      .then((rows) => {
        if (!cancelled) setNodeEventPage(rows);
      })
      .catch((e) => {
        if (!cancelled) {
          setNodeEventPage(null);
          setNodeEventErr(errMsg(e, '节点事件加载失败（已回落本地窗口）'));
        }
      })
      .finally(() => {
        if (!cancelled) setNodeEventLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [inspect, nodeWindow, sid, nodeRange?.start, nodeRange?.end]);

  const nodeEventRows = useMemo(() => {
    if (!inspect) return [] as WireEvent[];
    if (nodeWindow && nodeEventPage) return nodeEventPage.slice(-200).reverse();
    return nodeScopedEvents(events, inspect.id, nodeWindow).slice(-80).reverse();
  }, [events, inspect, nodeWindow, nodeEventPage]);

  const report = useMemo(() => parseNodeReport(artifact?.report), [artifact]);
  // 节点产物里的可视化附件（LoopForge 节点产物同款）：与终报图表共用归一化/渲染链，
  // 畸形 spec 由 normalizeCharts 剔除（宁缺毋滥），不阻断报告正文。
  const reportCharts = useMemo(() => normalizeCharts(report?.charts), [report]);

  const columns: ColumnsType<RunNode> = [
    {
      title: '节点',
      dataIndex: 'id',
      width: 220,
      render: (v: string, r: RunNode) => (
        <Space size={4}>
          <Typography.Text className="mono" style={{ fontSize: 12 }} ellipsis={{ tooltip: v }}>
            {v}
          </Typography.Text>
          {r.hasArtifact ? <Tag color="blue">产物</Tag> : null}
        </Space>
      ),
    },
    { title: '类型', dataIndex: 'type', width: 90, render: (v: string) => <Tag>{v || '—'}</Tag> },
    {
      title: '状态', dataIndex: 'status', width: 130,
      render: (v: string, r: RunNode) => (
        <Space size={4}>
          <StatusBadge kind="node" status={v} />
          {r.stale ? <Tag color="orange">旧结果</Tag> : null}
        </Space>
      ),
    },
    { title: '时间', dataIndex: 'at', width: 150, render: (v: string) => fmtDateTime(v) },
    {
      title: '耗时',
      width: 80,
      render: (_, r) => (
        <Typography.Text type="secondary" style={{ fontSize: 11 }}>
          {nodeDuration(r.firstAt, r.at) || '—'}
        </Typography.Text>
      ),
    },
    {
      title: '重试',
      width: 80,
      render: (_, r) =>
        r.retryCount ? (
          <Tooltip
            title={`已重试 ${r.retryCount} 次${r.maxAttempts ? `（上限 ${r.maxAttempts} 次）` : ''}${
              r.lastError ? `\n最近错误：${r.lastError}` : ''
            }`}
          >
            <Tag color="gold" style={{ margin: 0 }}>
              {r.retryCount} 次
            </Tag>
          </Tooltip>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
    {
      title: '退回',
      width: 80,
      render: (_, r) =>
        r.reworkCount ? (
          <Tooltip title={`人工退回重跑 ${r.reworkCount} 次（从该节点重开，复用上游产物）`}>
            <Tag color="orange" style={{ margin: 0 }}>
              {r.reworkCount} 次
            </Tag>
          </Tooltip>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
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
      width: 128,
      render: (_, r) => (
        <Space size={8}>
          <Button size="small" type="link" style={{ padding: 0 }} onClick={() => void inspectNode(r)}>
            检查
          </Button>
          {terminal ? (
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
          )}
        </Space>
      ),
    },
  ];

  const title = run ? `运行详情 · ${run.session_id}` : '运行详情';
  const extra = sid ? (
          <Space size={6}>
            <Button
              size="small"
              onClick={() => {
                // 可分享运行深链（#/runs/<session_id>；App 深链直接落到会话时间线）。
                void copyText(`${window.location.origin}${window.location.pathname}#/runs/${sid}`)
                  .then(() => message.success('运行链接已复制'))
                  .catch(() => message.warning('复制失败，请手动复制地址栏'));
              }}
            >
              链接
            </Button>
            <Button size="small" onClick={() => { setReplayInput(''); setReplayOpen(true); }}>
              回放
            </Button>
            {slug ? (
              <Button size="small" onClick={() => setTopoOpen(true)}>
                拓扑
              </Button>
            ) : null}
            {detail?.session?.entry === 'chain' && (status === 'running' || status === 'paused') ? (
              <Button size="small" loading={pausing} onClick={() => void togglePause()}>
                {status === 'paused' ? '继续' : '暂停'}
              </Button>
            ) : null}
            {!terminal ? (
              <Popconfirm
                title="取消本次运行？"
                description="取消是终态：保留已完成节点产物，但不再继续后续节点。"
                okText="取消运行"
                okButtonProps={{ danger: true }}
                cancelText="返回"
                onConfirm={() => void doCancel()}
              >
                <Button size="small" danger loading={cancelling}>
                  取消
                </Button>
              </Popconfirm>
            ) : null}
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
        ) : null;
  const body = (
    <>
      {error ? <Alert type="error" showIcon title={error} style={{ marginBottom: 12 }} /> : null}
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
                {meta.status === 'paused' ? (
                  <Alert
                    type="warning"
                    showIcon
                    title="运行已暂停"
                    description="当前波次节点跑完后不再调度下一波；可打开会话补充上下文（入队，恢复后消费），点右上「继续」恢复。"
                    style={{ marginBottom: 12 }}
                  />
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
                    title="没有 chain_node 事件"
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
            children: (
              <div>
                <Space size={8} style={{ marginBottom: 8 }}>
                  <Button size="small" icon={<DownloadOutlined />} onClick={exportTrace} disabled={!traceRows.length}>
                    导出轨迹
                  </Button>
                  <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                    当前窗口 {traceRows.length} 条（最多回溯 300 条事件）
                  </Typography.Text>
                </Space>
                {traceRows.length === 0 ? (
                <Alert type="info" showIcon title="事件窗口内没有可展示的轨迹" description="该运行可能是刚创建，或事件总线丢帧。打开会话可看完整时间线。" />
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
                )}
              </div>
            ),
          },
          {
            key: 'artifacts',
            label: '产物',
            // 懒挂载：未切到本页签不发请求（运行记录页/既有单测零额外流量）。
            children: tab === 'artifacts' && sid ? <RunArtifactsTab sessionId={sid} /> : null,
          },
          {
            key: 'workspace',
            label: '工作区',
            children: tab === 'workspace' && sid ? <RunWorkspaceTab sessionId={sid} /> : null,
          },
        ]}
      />
      <Drawer
        size={560}
        open={!!inspect}
        onClose={() => {
          setInspect(null);
          setArtifact(null);
          setArtifactErr('');
        }}
        title={inspect ? `节点 · ${inspect.id}` : '节点'}
        extra={
          inspect && sid ? (
            <Button size="small" onClick={() => void inspectNode(inspect)} loading={artifactLoading}>
              重新加载
            </Button>
          ) : null
        }
      >
        {inspect ? (
          <>
            <Descriptions
              size="small"
              column={2}
              bordered
              items={[
                { key: 'id', label: '节点', children: inspect.id, span: 2 },
                { key: 'type', label: '类型', children: inspect.type || '—' },
                { key: 'status', label: '状态', children: <StatusBadge kind="node" status={inspect.status} /> },
                {
                  key: 'stale', label: '产物状态',
                  children: inspect.stale ? <Tag color="orange">旧结果（节点已重开，待重跑覆盖）</Tag> : '当前有效',
                },
                {
                  key: 'retry',
                  label: '重试',
                  children: inspect.retryCount
                    ? `${inspect.retryCount} 次${inspect.maxAttempts ? `（上限 ${inspect.maxAttempts}）` : ''}`
                    : '—',
                },
                ...(inspect.lastError
                  ? [{
                      key: 'err', label: '最近错误', span: 2,
                      children: (
                        <Typography.Text type="danger" style={{ fontSize: 12 }}>
                          {inspect.lastError}
                        </Typography.Text>
                      ),
                    }]
                  : []),
                { key: 'ref', label: '凭据', children: inspect.ref || '—' },
                { key: 'at', label: '最近事件', children: fmtDateTime(inspect.at) },
              ]}
            />
            {artifactLoading ? (
              <Typography.Text type="secondary" style={{ display: 'block', marginTop: 12 }}>
                产物加载中…
              </Typography.Text>
            ) : null}
            {!artifactLoading && artifactErr ? (
              <Alert
                type="info"
                showIcon
                style={{ marginTop: 12 }}
                title="该节点没有持久产物"
                description={`${artifactErr}（条件/审批/通知类节点不产报告；运行未收尾时产物也尚未落库）`}
              />
            ) : null}
            {!artifactLoading && artifact ? (
              <div className="run-node-report">
                <div className="run-node-report-head">
                  <Typography.Title level={5} style={{ marginTop: 16 }}>
                    产物报告
                  </Typography.Title>
                  <Button
                    size="small"
                    type="link"
                    style={{ padding: 0 }}
                    disabled={!artifact.report}
                    onClick={() => {
                      void copyText(artifact.report ?? '')
                        .then(() => message.success('报告 JSON 已复制'))
                        .catch(() => message.error('复制失败（浏览器未授权剪贴板）'));
                    }}
                  >
                    复制 JSON
                  </Button>
                </div>
                {report ? (
                  <>
                    {report.conclusion ? (
                      <section>
                        <Typography.Text strong>结论</Typography.Text>
                        <p className="run-node-report-text">{report.conclusion}</p>
                      </section>
                    ) : null}
                    {report.symptom ? (
                      <section>
                        <Typography.Text strong>症状</Typography.Text>
                        <p className="run-node-report-text">{report.symptom}</p>
                      </section>
                    ) : null}
                    {report.impact ? (
                      <section>
                        <Typography.Text strong>影响</Typography.Text>
                        <p className="run-node-report-text">{report.impact}</p>
                      </section>
                    ) : null}
                    {report.recommendation?.steps?.length ? (
                      <section>
                        <Typography.Text strong>建议步骤</Typography.Text>
                        <ol className="run-node-report-text">
                          {report.recommendation.steps.map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ol>
                      </section>
                    ) : null}
                    {report.evidence?.length ? (
                      <section>
                        <Typography.Text strong>证据（{report.evidence.length}）</Typography.Text>
                        <ul className="run-node-evidence">
                          {report.evidence.map((e, i) => (
                            <li key={i}>
                              {e.tool ? <code>{e.tool}</code> : null}
                              <span>{e.snippet || e.interpretation || '—'}</span>
                            </li>
                          ))}
                        </ul>
                      </section>
                    ) : null}
                    {reportCharts.length ? (
                      <section>
                        <Typography.Text strong>可视化（{reportCharts.length}）</Typography.Text>
                        <div className="run-node-charts">
                          {reportCharts.map((spec, i) => (
                            <ChartBlock key={`${spec.kind}-${i}`} spec={spec} />
                          ))}
                        </div>
                      </section>
                    ) : null}
                    <details className="run-node-raw">
                      <summary>原始 JSON</summary>
                      <pre className="run-node-extra">{JSON.stringify(report, null, 2)}</pre>
                    </details>
                  </>
                ) : (
                  <pre className="run-node-extra">{artifact.report || '（报告为空）'}</pre>
                )}
              </div>
            ) : null}
            <div className="run-node-events">
              <div className="run-node-events-head">
                <Typography.Title level={5} style={{ marginTop: 16 }}>
                  节点事件（{nodeEventRows.length}）
                </Typography.Title>
                <Space size={6}>
                  <Checkbox checked={nodeWindow} onChange={(e) => setNodeWindow(e.target.checked)}>
                    含窗口活动
                  </Checkbox>
                  <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                    {nodeWindow
                      ? nodeRange && nodeEventPage
                        ? `后端精确区间 [${nodeRange.start}, ${nodeRange.end}]${nodeEventPage.length >= 2000 ? '（前 2000 条）' : ''}`
                        : nodeEventLoading
                          ? '区间加载中…'
                          : nodeRange
                            ? '区间加载失败，按本地窗口近似'
                            : '历史产物无区间，按本地窗口近似'
                      : '仅链级事件'}
                  </Typography.Text>
                </Space>
              </div>
              {nodeEventErr ? (
                <Alert type="warning" showIcon title={nodeEventErr} style={{ marginBottom: 8 }} />
              ) : null}
              {nodeEventRows.length === 0 ? (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  事件窗口内没有该节点的事件（事件可能已截断或该节点仅产报告）。
                </Typography.Text>
              ) : (
                <div className="run-trace" role="list">
                  {nodeEventRows.map((e) => (
                    <div className="run-trace-row" role="listitem" key={e.id}>
                      <span className="run-trace-time">{fmtDateTime(e.occurred_at)}</span>
                      <span className={`run-trace-type run-trace-type--${e.level || 'info'}`}>{e.type}</span>
                      <span className="run-trace-text" title={eventPreview(e)}>
                        {eventPreview(e) || '—'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : null}
      </Drawer>
      <Modal
        title="回放历史运行（当前配置）"
        open={replayOpen}
        onOk={() => void doReplay()}
        onCancel={() => setReplayOpen(false)}
        okText="回放"
        confirmLoading={replaying}
        destroyOnHidden
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          以「当前」专家/工作流/模型配置重跑源会话的首条输入，生成一个独立新会话（源运行与产物不变），
          用于新旧配置成对样本对比。
        </Typography.Paragraph>
        <Typography.Text strong>覆盖输入（可选）</Typography.Text>
        <Input.TextArea
          rows={4}
          value={replayInput}
          onChange={(e) => setReplayInput(e.target.value)}
          placeholder="留空=使用源会话首条输入；填写则按新输入回放"
          maxLength={8000}
          style={{ marginTop: 6 }}
        />
      </Modal>
      {slug ? (
        <ChainTopologyDrawer
          open={topoOpen}
          slug={slug}
          sessionId={sid}
          events={events}
          onClose={() => setTopoOpen(false)}
        />
      ) : null}
    </>
  );

  // P3 独立运行详情页形态（LF run-approval 图对位）：返回条 + 标题 + 元数据 chip 行
  // （Run id/状态/链 slug/入口）+ 原操作行（extra）+ 正文；open=false 不渲染。
  if (variant === 'page') {
    if (!open) return null;
    return (
      <div className="run-detail-page">
        <div className="run-detail-page-head">
          <Button icon={<ArrowLeftOutlined />} onClick={onClose}>
            返回
          </Button>
          <Typography.Title level={5} style={{ margin: 0 }}>
            {title}
          </Typography.Title>
          <Space size={6} wrap>
            {sid ? <Tag>{sid}</Tag> : null}
            {status ? <Tag color="blue">{status}</Tag> : null}
            {slug ? <Tag color="geekblue">{slug}</Tag> : null}
            {detail?.session?.entry ? <Tag>{detail.session.entry}</Tag> : null}
          </Space>
          <span style={{ flex: 1 }} />
          {extra}
        </div>
        <div className="run-detail-page-body">{body}</div>
      </div>
    );
  }

  return (
    <Drawer size={760} open={open} onClose={onClose} title={title} extra={extra}>
      {body}
    </Drawer>
  );
}