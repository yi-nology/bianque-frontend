// 交付分析卡（LoopForge 统计·交付 Tab 对齐）：
// 需求 → 已派发 → 执行成功 → 已交付 四段漏斗，按负责人/来源/工作流下钻 + 需求明细 + CSV。
//
// 口径诚实面：平台尚未接仓库 PR/MR 状态，漏斗止于「已交付」，不画 PR 段；
// delivered 取 requirement.delivery_state（与需求看板同源）。
import { App as AntApp, Button, Card, Empty, Segmented, Space, Table, Tabs, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { CardExpandModal } from './CardExpandModal';
import { useCallback, useEffect, useState } from 'react';
import { getDeliveryAnalytics } from '../../api/requirements';
import type {
  DeliveryAnalyticsView,
  DeliveryChainRowView,
  DeliveryDetailRowView,
  DeliveryOwnerRowView,
  DeliverySourceRowView,
} from '../../types/api';
import { errMsg } from '../../api/client';
import { useAuthStore } from '../../store/authStore';
import { downloadCSV, toCSV } from '../../utils/overview';
import { fmtDateTime } from '../../utils/datetime';

const DAY_OPTIONS = [7, 30, 90] as const;

export function DeliveryAnalyticsCard() {
  const { message } = AntApp.useApp();
  const role = useAuthStore((s) => s.role);
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<DeliveryAnalyticsView | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await getDeliveryAnalytics(days));
    } catch (e) {
      // 宿主未包 AntApp（隔离单测）时 useApp 返回空壳：不因错误出口缺失制造 unhandled。
      message?.error?.(errMsg(e, '交付分析加载失败'));
    } finally {
      setLoading(false);
    }
  }, [days, message]);

  useEffect(() => {
    if (role !== 'anonymous') void load();
  }, [role, load]);

  if (role === 'anonymous') return null;

  const f = data?.funnel;
  const pct = (n?: number) => {
    if (!f || !f.total || !n) return '0%';
    return `${Math.round((n * 100) / f.total)}%`;
  };
  const stages = [
    { key: 'total', label: '需求', value: f?.total ?? 0, hint: '窗口内创建' },
    { key: 'dispatched', label: '已派发', value: f?.dispatched ?? 0, hint: '有回链会话' },
    { key: 'succeeded', label: '执行成功', value: f?.succeeded ?? 0, hint: '至少一条会话成功' },
    { key: 'delivered', label: '已交付', value: f?.delivered ?? 0, hint: '交付态=delivered' },
  ];

  const ownerColumns: ColumnsType<DeliveryOwnerRowView> = [
    { title: '负责人', dataIndex: 'owner', width: 140, ellipsis: true },
    { title: '需求', dataIndex: 'total', width: 80 },
    { title: '进行中', dataIndex: 'in_progress', width: 90 },
    { title: '已交付', dataIndex: 'delivered', width: 90 },
    { title: '交付率', dataIndex: 'delivery_pct', width: 90, render: (v: number) => `${(v || 0).toFixed(1)}%` },
  ];
  const sourceColumns: ColumnsType<DeliverySourceRowView> = [
    { title: '来源', dataIndex: 'source', width: 140, render: (v: string) => <Tag>{v || 'unknown'}</Tag> },
    { title: '需求', dataIndex: 'total', width: 80 },
    { title: '已派发', dataIndex: 'dispatched', width: 90 },
    { title: '已交付', dataIndex: 'delivered', width: 90 },
  ];
  const chainColumns: ColumnsType<DeliveryChainRowView> = [
    { title: '工作流', dataIndex: 'chain_slug', width: 240, ellipsis: true },
    { title: '需求', dataIndex: 'total', width: 80 },
    { title: '已派发', dataIndex: 'dispatched', width: 90 },
    { title: '执行成功', dataIndex: 'succeeded', width: 100 },
    { title: '已交付', dataIndex: 'delivered', width: 90 },
    { title: '交付率', dataIndex: 'delivery_pct', width: 90, render: (v: number) => `${(v || 0).toFixed(1)}%` },
  ];
  const detailColumns: ColumnsType<DeliveryDetailRowView> = [
    { title: 'ID', dataIndex: 'id', width: 70 },
    { title: '需求', dataIndex: 'title', width: 260, ellipsis: true },
    { title: '负责人', dataIndex: 'owner', width: 110, render: (v?: string) => v || '—' },
    { title: '状态', dataIndex: 'status', width: 100, render: (v: string) => <Tag>{v}</Tag> },
    {
      title: '交付', dataIndex: 'delivery_state', width: 100,
      render: (v: string) => (v === 'delivered' ? <Tag color="green">已交付</Tag> : v === 'reopened' ? <Tag color="orange">重开</Tag> : '—'),
    },
    { title: '来源', dataIndex: 'source_type', width: 100, render: (v: string) => <Tag>{v || '—'}</Tag> },
    { title: '工作流', dataIndex: 'chain_slug', width: 200, ellipsis: true, render: (v?: string) => v || '—' },
    {
      title: '最新会话', dataIndex: 'latest_session_state', width: 120,
      render: (v: string, r: DeliveryDetailRowView) => (v ? <Tag>{v} · {r.session_count}</Tag> : '—'),
    },
    { title: '更新', dataIndex: 'updated_at', width: 160, render: (v: string) => fmtDateTime(v) },
  ];

  const exportDetails = () => {
    if (!data) return;
    const rows = data.details.map((r) => [
      r.id, r.title, r.owner, r.status, r.delivery_state, r.source_type,
      r.chain_slug, r.latest_session_state, r.session_count, r.updated_at,
    ]);
    downloadCSV(
      `交付明细-${data.days}天-${new Date().toISOString().slice(0, 10)}.csv`,
      toCSV(['ID', '需求', '负责人', '状态', '交付态', '来源', '工作流', '最新会话', '会话数', '更新时间'], rows),
    );
  };

  return (
    <Card
      size="small"
      title={`交付分析（近 ${days} 天）`}
      style={{ marginTop: 12 }}
      loading={loading}
      extra={
        <Space size={8}>
          <CardExpandModal title="交付分析" render={() => <DeliveryAnalyticsCard />} />
          <Segmented
            size="small"
            value={days}
            options={DAY_OPTIONS.map((d) => ({ value: d, label: `${d} 天` }))}
            onChange={(v) => setDays(Number(v))}
          />
          <Button size="small" onClick={exportDetails} disabled={!data?.details.length}>
            导出 CSV
          </Button>
        </Space>
      }
    >
      {!data || data.funnel.total === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`近 ${days} 天暂无需求数据`} />
      ) : (
        <>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            {stages.map((s) => (
              <div key={s.key} style={{ flex: '1 1 180px', minWidth: 150, padding: '10px 12px', borderRadius: 8, background: 'var(--fn-bg-secondary)' }}>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>{s.label}</Typography.Text>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                  <Typography.Text strong style={{ fontSize: 24 }}>{s.value}</Typography.Text>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>{pct(s.value)}</Typography.Text>
                </div>
                <Typography.Text type="secondary" style={{ fontSize: 11 }}>{s.hint}</Typography.Text>
              </div>
            ))}
          </div>
          <Tabs
            size="small"
            items={[
              { key: 'owner', label: `负责人 ${data.by_owner.length}`, children: <Table size="small" rowKey="owner" columns={ownerColumns} dataSource={data.by_owner} pagination={false} scroll={{ x: 490 }} /> },
              { key: 'source', label: `来源 ${data.by_source.length}`, children: <Table size="small" rowKey="source" columns={sourceColumns} dataSource={data.by_source} pagination={false} scroll={{ x: 400 }} /> },
              { key: 'chain', label: `工作流 ${data.by_chain.length}`, children: <Table size="small" rowKey="chain_slug" columns={chainColumns} dataSource={data.by_chain} pagination={false} scroll={{ x: 690 }} /> },
              { key: 'detail', label: `明细 ${data.details.length}`, children: <Table size="small" rowKey="id" columns={detailColumns} dataSource={data.details} pagination={false} scroll={{ x: 1350 }} /> },
            ]}
          />
          <Typography.Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 6 }}>
            口径：需求窗口=创建时间；已派发=有回链会话；执行成功=至少一条会话 succeeded；已交付=交付态 delivered。
            平台尚未接仓库 PR/MR 状态，漏斗不设 PR 段。
          </Typography.Text>
        </>
      )}
    </Card>
  );
}