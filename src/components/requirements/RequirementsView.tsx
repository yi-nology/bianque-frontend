// 需求页（M2c，frontend issue #3）：需求列表 + 看板聚合 + 详情抽屉。
//
// 产品语义（后端 M1b 契约，wire=types/api/requirements.ts）：
//   - status=工作流态 open/in_progress/done/cancelled/failed（done 仅经交付判定）；
//   - delivery_state=独立维度 ''|delivered|reopened（done 挂新会话=复发）；
//   - run_state=后端从关联会话派生的运行态徽标——前端零聚合直接消费。
//
// 本页形态：顶部看板计数条（board 端点计数，点击切换过滤=看板聚合最小形态；
// 列式 kanban 挂 M2c 后续）+ keyset 分页列表 + 详情抽屉（关联会话+四操作）。
import { App as AntApp, Button, Drawer, Input, Popconfirm, Select, Space, Table, Tag, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useCallback, useEffect, useState } from 'react';
import { errMsg } from '../../api/client';
import {
  deleteRequirement, deliverRequirement, getRequirement, getRequirementBoard,
  linkRequirement, listRequirements, unlinkRequirement,
  type RequirementBoard, type RequirementView,
} from '../../api/requirements';
import { fmtDateTime } from '../../utils/datetime';

const STATUS_META: Record<string, { label: string; color: string }> = {
  open: { label: '待处理', color: 'default' },
  in_progress: { label: '处理中', color: 'processing' },
  done: { label: '已闭环', color: 'success' },
  cancelled: { label: '已取消', color: 'default' },
  failed: { label: '失败关闭', color: 'error' },
};
const PRIORITY_META: Record<string, { label: string; color: string }> = {
  low: { label: '低', color: 'default' },
  medium: { label: '中', color: 'blue' },
  high: { label: '高', color: 'orange' },
  urgent: { label: '紧急', color: 'red' },
};
const RUN_STATE_META: Record<string, { label: string; color: string }> = {
  running: { label: '运行中', color: 'processing' },
  awaiting_approval: { label: '待审批', color: 'warning' },
  pending_clarify: { label: '待澄清', color: 'gold' },
};
const SOURCE_LABEL: Record<string, string> = {
  webhook: '事件源', ticket: '工单', im: 'IM', manual: '手动',
};
const BOARD_STATUSES = ['open', 'in_progress', 'done', 'cancelled', 'failed'] as const;

interface Filters {
  status?: string;
  priority?: string;
  team?: string;
}

export function RequirementsView() {
  const { message } = AntApp.useApp();
  const [rows, setRows] = useState<RequirementView[]>([]);
  const [next, setNext] = useState('');
  const [loading, setLoading] = useState(false);
  const [board, setBoard] = useState<RequirementBoard | null>(null);
  const [filters, setFilters] = useState<Filters>({});
  const [detail, setDetail] = useState<RequirementView | null>(null);
  const [linkSID, setLinkSID] = useState('');

  const loadFirst = useCallback(async (f: Filters) => {
    setLoading(true);
    try {
      const r = await listRequirements({ limit: 50, status: f.status, priority: f.priority, team: f.team });
      setRows(r.items ?? []);
      setNext(r.next_cursor ?? '');
    } catch (e) {
      message.error(errMsg(e, '需求列表加载失败'));
    } finally {
      setLoading(false);
    }
  }, [message]);

  const loadMore = async () => {
    if (!next) return;
    setLoading(true);
    try {
      const r = await listRequirements({ cursor: next, limit: 50, ...filters });
      setRows((prev) => [...prev, ...(r.items ?? [])]);
      setNext(r.next_cursor ?? '');
    } catch (e) {
      message.error(errMsg(e, '加载更多失败'));
    } finally {
      setLoading(false);
    }
  };

  const loadBoard = useCallback(async () => {
    try {
      setBoard(await getRequirementBoard());
    } catch {
      setBoard(null); // 看板计数降级静默：列表仍可用
    }
  }, []);

  useEffect(() => {
    void loadFirst({});
    void loadBoard();
  }, [loadFirst, loadBoard]);

  const refresh = async () => {
    await Promise.all([loadFirst(filters), loadBoard()]);
    if (detail) {
      try {
        setDetail(await getRequirement(detail.requirement_id));
      } catch {
        setDetail(null);
      }
    }
  };

  const doDeliver = async (id: number) => {
    try {
      await deliverRequirement(id);
      message.success('已交付（done + delivered）');
      await refresh();
    } catch (e) {
      message.error(errMsg(e, '交付失败'));
    }
  };

  const doDelete = async (id: number) => {
    try {
      await deleteRequirement(id, true);
      message.success('已删除');
      await refresh();
    } catch (e) {
      message.error(errMsg(e, '删除失败'));
    }
  };

  const doLink = async () => {
    if (!detail || !linkSID.trim()) return;
    try {
      await linkRequirement(detail.requirement_id, linkSID.trim());
      setLinkSID('');
      message.success('已关联会话');
      await refresh();
    } catch (e) {
      message.error(errMsg(e, '关联失败（会话需存在且可见）'));
    }
  };

  const doUnlink = async (sid: string) => {
    if (!detail) return;
    try {
      await unlinkRequirement(detail.requirement_id, sid);
      message.success('已解除关联');
      await refresh();
    } catch (e) {
      message.error(errMsg(e, '解除失败'));
    }
  };

  const columns: ColumnsType<RequirementView> = [
    { title: '标题', dataIndex: 'title', ellipsis: true, render: (v: string, r) => <a onClick={() => setDetail(r)}>{v}</a> },
    {
      title: '状态', dataIndex: 'status', width: 100,
      render: (v: string) => <Tag color={STATUS_META[v]?.color}>{STATUS_META[v]?.label ?? v}</Tag>,
    },
    {
      title: '运行态', dataIndex: 'run_state', width: 100,
      render: (v?: string) =>
        v && RUN_STATE_META[v] ? <Tag color={RUN_STATE_META[v].color}>{RUN_STATE_META[v].label}</Tag> : <span style={{ color: 'var(--text-tertiary, #999)' }}>—</span>,
    },
    {
      title: '优先级', dataIndex: 'priority', width: 86,
      render: (v: string) => <Tag color={PRIORITY_META[v]?.color}>{PRIORITY_META[v]?.label ?? v}</Tag>,
    },
    { title: '负责人', dataIndex: 'owner', width: 120, ellipsis: true, render: (v?: string) => v || '—' },
    {
      title: '交付', dataIndex: 'delivery_state', width: 90,
      render: (v?: string) =>
        v === 'delivered' ? <Tag color="success">已交付</Tag> : v === 'reopened' ? <Tag color="warning">复发</Tag> : <span style={{ color: 'var(--text-tertiary, #999)' }}>—</span>,
    },
    { title: '来源', dataIndex: 'source_type', width: 86, render: (v: string) => SOURCE_LABEL[v] ?? v },
    { title: '更新时间', dataIndex: 'updated_at', width: 170, render: (v: string) => fmtDateTime(v) },
    {
      title: '操作', width: 140,
      render: (_, r) => (
        <Space size={4}>
          {r.status !== 'done' && r.status !== 'cancelled' ? (
            <Tooltip title="交付判定：报告确认/工单回写完成 → done+delivered">
              <Button size="small" type="link" onClick={() => void doDeliver(r.requirement_id)}>交付</Button>
            </Tooltip>
          ) : null}
          <Popconfirm title="强制删除（解除全部关联后删行）" onConfirm={() => void doDelete(r.requirement_id)}>
            <Button size="small" type="link" danger>删除</Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div className="page">
      <Space style={{ marginBottom: 12 }} wrap>
        {BOARD_STATUSES.map((st) => {
          const m = STATUS_META[st];
          const count = board?.counts?.[st] ?? 0;
          return (
            <Tag.CheckableTag
              key={st}
              checked={filters.status === st}
              onChange={(checked) => {
                const f = { ...filters, status: checked ? st : undefined };
                setFilters(f);
                void loadFirst(f);
              }}
            >
              {m.label} {count}
            </Tag.CheckableTag>
          );
        })}
      </Space>
      <Space style={{ marginBottom: 12 }} wrap>
        <Select
          allowClear placeholder="优先级" style={{ width: 110 }} value={filters.priority}
          onChange={(v) => {
            const f = { ...filters, priority: v };
            setFilters(f);
            void loadFirst(f);
          }}
          options={Object.entries(PRIORITY_META).map(([k, m]) => ({ value: k, label: m.label }))}
        />
        <Input
          allowClear placeholder="团队 slug" style={{ width: 140 }}
          onPressEnter={(e) => {
            const f = { ...filters, team: (e.target as HTMLInputElement).value.trim() || undefined };
            setFilters(f);
            void loadFirst(f);
          }}
        />
        <span style={{ color: 'var(--text-tertiary, #999)', fontSize: 12 }}>
          来源三通道（事件源/工单/IM）自动建档；此处为手动通道与全局视图
        </span>
      </Space>
      <Table
        size="small" rowKey="requirement_id" loading={loading}
        columns={columns} dataSource={rows} pagination={false} scroll={{ x: 1100 }}
      />
      {next ? (
        <div style={{ textAlign: 'center', marginTop: 12 }}>
          <Button onClick={() => void loadMore()} loading={loading}>加载更多</Button>
        </div>
      ) : null}
      <Drawer width={520} open={!!detail} onClose={() => setDetail(null)} title={detail ? `需求 #${detail.requirement_id}` : ''}>
        {detail ? (
          <Space direction="vertical" style={{ width: '100%' }} size={14}>
            <div>
              <b>{detail.title}</b>
              <div style={{ marginTop: 6 }}>
                <Tag color={STATUS_META[detail.status]?.color}>{STATUS_META[detail.status]?.label ?? detail.status}</Tag>
                <Tag color={PRIORITY_META[detail.priority]?.color}>{PRIORITY_META[detail.priority]?.label ?? detail.priority}</Tag>
                {detail.run_state ? <Tag color={RUN_STATE_META[detail.run_state]?.color}>{RUN_STATE_META[detail.run_state]?.label ?? detail.run_state}</Tag> : null}
              </div>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-tertiary, #999)' }}>
              来源 {SOURCE_LABEL[detail.source_type] ?? detail.source_type} · 创建 {fmtDateTime(detail.created_at)} · 更新 {fmtDateTime(detail.updated_at)}
            </div>
            <div>
              <div style={{ marginBottom: 6 }}>关联会话（{detail.session_ids?.length ?? 0}）</div>
              {(detail.session_ids ?? []).map((sid) => (
                <div key={sid} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}>
                  <code>{sid}</code>
                  <Button size="small" type="link" onClick={() => void doUnlink(sid)}>解除</Button>
                </div>
              ))}
              <Space.Compact style={{ width: '100%', marginTop: 8 }}>
                <Input placeholder="会话 ID（关联/更换）" value={linkSID} onChange={(e) => setLinkSID(e.target.value)} />
                <Button type="primary" onClick={() => void doLink()}>关联</Button>
              </Space.Compact>
            </div>
            <Space>
              {detail.status !== 'done' && detail.status !== 'cancelled' ? (
                <Button type="primary" onClick={() => void doDeliver(detail.requirement_id)}>交付判定</Button>
              ) : null}
              <Popconfirm title="强制删除（解除全部关联后删行）" onConfirm={() => void doDelete(detail.requirement_id)}>
                <Button danger>删除需求</Button>
              </Popconfirm>
            </Space>
          </Space>
        ) : null}
      </Drawer>
    </div>
  );
}
