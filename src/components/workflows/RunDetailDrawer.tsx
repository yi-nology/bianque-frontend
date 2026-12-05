// 运行/节点详情抽屉（frontend #6，对标 LoopForge Run 详情）。
//
// 数据面只用现成两端点：getSession（会话元信息）+ events?format=json（chain_node
// 事件流）。节点 = chain_node 事件按 node_id/path 去重后的最新状态；不新增后端
// 端点，事件有损/非链式运行显式提示（不假装「没有节点=没有执行」）。
import { App as AntApp, Alert, Button, Descriptions, Drawer, Popconfirm, Space, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react'; // React 19：JSX namespace 移出全局（批654 同款）
import { errMsg } from '../../api/client';
import { getSession, listEventsBefore, rerunSessionNode } from '../../api/sessions';
import { useAssetNav } from '../../store/assetNavStore';
import { fmtDateTime } from '../../utils/datetime';
import { costLabel } from '../../utils/usage';
import { SessionStatusTag } from '../shared/StatusTag';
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

const NODE_STATUS_META: Record<string, { color: string; label: string }> = {
  succeeded: { color: 'success', label: '成功' },
  failed: { color: 'error', label: '失败' },
  degraded: { color: 'warning', label: '降级' },
  running: { color: 'processing', label: '运行中' },
  waiting: { color: 'gold', label: '待决策' },
  waiting_approval: { color: 'gold', label: '待审批' },
  approved: { color: 'success', label: '已批准' },
  rejected: { color: 'error', label: '已驳回' },
  expired: { color: 'orange', label: '已超时' },
  skipped: { color: 'default', label: '跳过' },
  created: { color: 'default', label: '已创建' },
};

function nodeTag(status: string): JSX.Element {
  const m = NODE_STATUS_META[status] ?? { color: 'default', label: status || '未知' };
  return <Tag color={m.color}>{m.label}</Tag>;
}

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

function extraText(extra: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(extra)) {
    if (v === null || v === undefined || v === '') continue;
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    parts.push(`${k}=${s.length > 80 ? `${s.slice(0, 80)}…` : s}`);
  }
  return parts.join(' · ');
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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [rerunning, setRerunning] = useState('');

  const sid = run?.session_id ?? '';
  const load = useCallback(async () => {
    if (!sid) return;
    setLoading(true);
    setError('');
    try {
      const [d, events] = await Promise.all([
        getSession(sid),
        listEventsBefore(sid, Number.MAX_SAFE_INTEGER, 500),
      ]);
      setDetail(d);
      setNodes(collectNodes(events));
    } catch (e) {
      setError(errMsg(e, '运行详情加载失败'));
    } finally {
      setLoading(false);
    }
  }, [sid]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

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
    { title: '状态', dataIndex: 'status', width: 96, render: (v: string) => nodeTag(v) },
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
      <Descriptions
        size="small"
        column={2}
        bordered
        items={[
          { key: 'title', label: '标题', children: meta.title, span: 2 },
          { key: 'status', label: '状态', children: <SessionStatusTag status={meta.status} /> },
          { key: 'host', label: '目标', children: meta.host },
          { key: 'llm', label: 'LLM 调用', children: String(meta.llmCalls) },
          { key: 'tokens', label: 'Tokens', children: String(meta.tokens) },
          {
            key: 'cost',
            label: '成本',
            children: costLabel(meta.cost, meta.costStatus) || '—',
          },
          { key: 'updated', label: '更新时间', children: meta.updatedAt ? fmtDateTime(meta.updatedAt) : '—' },
        ]}
      />
      <Typography.Title level={5} style={{ marginTop: 18 }}>
        节点执行（{nodes.length}）
      </Typography.Title>
      {!loading && nodes.length === 0 ? (
        <Alert
          type="info"
          showIcon
          message="没有 chain_node 事件"
          description="该运行不是链式执行，或事件流窗口内没有节点事件（总线有损时可能丢帧）。可打开会话查看完整时间线。"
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
        />
      )}
    </Drawer>
  );
}