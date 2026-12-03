// 效能卡片（M5-B2，spec §7.2）：成功率/运行数/人工决策/Token 按日·周·月分桶。
//
// 口径（与后端 M5-B1 成文一致）：success_rate 分母=已结算（成功+失败），取消独立列
// 不入分母；耗时仅终态会话；人工决策排除 system_policy 代批。
// 导出：自包含 SVG（单文件、无外链/脚本），供评审留档。
import { App as AntApp, Button, Card, Segmented, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useCallback, useEffect, useState } from 'react';
import { errMsg } from '../../api/client';
import { getEfficiencyReport } from '../../api/usage';
import type { EfficiencyBucketView, EfficiencyReportView } from '../../types/api';
import { EmptyState, ErrorState, LoadingState } from '../shared/StateViews';
import { efficiencySVG } from '../../utils/efficiencySvg';

const UNIT_OPTIONS = [
  { value: 'day', label: '日' },
  { value: 'week', label: '周' },
  { value: 'month', label: '月' },
] as const;

export function EfficiencyCard({ isAdmin }: { isAdmin: boolean }) {
  const { message } = AntApp.useApp();
  const [days, setDays] = useState(30);
  const [unit, setUnit] = useState<'day' | 'week' | 'month'>('day');
  const [rep, setRep] = useState<EfficiencyReportView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRep(await getEfficiencyReport(days, unit));
      setError('');
    } catch (e) {
      setError(errMsg(e, '效能报表加载失败'));
    } finally {
      setLoading(false);
    }
  }, [days, unit]);

  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);

  if (!isAdmin) return null;

  const doExport = () => {
    if (!rep) return;
    try {
      const blob = new Blob([efficiencySVG(rep)], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bianque-efficiency-${rep.bucket_unit}-${rep.days}d.svg`;
      a.click();
      URL.revokeObjectURL(url);
      message.success('已导出 SVG');
    } catch (e) {
      message.error(errMsg(e, '导出失败'));
    }
  };

  const columns: ColumnsType<EfficiencyBucketView> = [
    { title: '时间', dataIndex: 'bucket', width: 120, render: (v: string) => <span className="mono">{v}</span> },
    { title: '会话', dataIndex: 'sessions', width: 70 },
    { title: '成功', dataIndex: 'succeeded', width: 70 },
    {
      title: '失败', dataIndex: 'failed', width: 70,
      render: (v: number) => (v > 0 ? <Typography.Text type="danger">{v}</Typography.Text> : 0),
    },
    { title: '取消', dataIndex: 'cancelled', width: 70 },
    {
      title: '成功率', dataIndex: 'success_rate', width: 90,
      render: (v: number) => (v > 0 ? <Tag color={v >= 80 ? 'green' : v >= 50 ? 'gold' : 'red'}>{v.toFixed(1)}%</Tag> : '—'),
    },
    { title: '人工决策', dataIndex: 'manual_decisions', width: 90 },
    { title: 'Token', dataIndex: 'tokens', width: 100, render: (v: number) => v.toLocaleString() },
    { title: '成本', dataIndex: 'cost_usd', width: 90, render: (v: number) => (v > 0 ? `$${v.toFixed(4)}` : '—') },
    { title: '均耗时', dataIndex: 'avg_duration_min', width: 80, render: (v: number) => `${v}min` },
  ];

  const data = rep ? [...rep.buckets, { ...rep.totals, bucket: '合计' }] : [];

  return (
    <div className="bq-insight-cell">
      <Card
        size="small"
        style={{ height: '100%' }}
        title={
          <Space size={8}>
            <Typography.Text style={{ fontSize: 14 }}>效能</Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              成功率分母=已结算；取消独立列；耗时仅终态
            </Typography.Text>
          </Space>
        }
        extra={
          <Space size={8}>
            <Segmented size="small" value={days} onChange={(v) => setDays(Number(v))} options={[7, 30, 90].map((d) => ({ value: d, label: `${d}天` }))} />
            <Segmented size="small" value={unit} onChange={(v) => setUnit(v as 'day' | 'week' | 'month')} options={[...UNIT_OPTIONS]} />
            <Button size="small" onClick={doExport} disabled={!rep}>导出 SVG</Button>
          </Space>
        }
      >
        {error && !rep ? (
          <ErrorState title="效能报表加载失败" error={error} onRetry={() => void load()} />
        ) : loading && !rep ? (
          <LoadingState rows={4} label="加载效能报表…" />
        ) : data.length === 0 ? (
          <EmptyState title="窗口内暂无会话" hint="调整时间窗或分桶粒度后重试" />
        ) : (
          <Table
            size="small"
            rowKey="bucket"
            loading={loading}
            columns={columns}
            dataSource={data}
            pagination={false}
            scroll={{ x: 880 }}
          />
        )}
      </Card>
    </div>
  );
}