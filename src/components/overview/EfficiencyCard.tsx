// 效能卡片（M5-B2，spec §7.2）：成功率/运行数/人工决策/Token 按日·周·月分桶。
//
// 口径（与后端 M5-B1 成文一致）：success_rate 分母=已结算（成功+失败），取消独立列
// 不入分母；耗时仅终态会话；人工决策排除 system_policy 代批。
// 导出：自包含 SVG（单文件、无外链/脚本），供评审留档。
import { App as AntApp, Button, Card, Segmented, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useCallback, useEffect, useState } from 'react';
import { errMsg } from '../../api/client';
import { getEfficiencyReport, getEfficiencySVG } from '../../api/usage';
import type { EfficiencyBucketView, EfficiencyReportView, ModeCountView } from '../../types/api';
import { EmptyState, ErrorState, LoadingState } from '../shared/StateViews';
import { efficiencySVG } from '../../utils/efficiencySvg';
import { CardExpandModal } from './CardExpandModal';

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

  const doExport = async () => {
    if (!rep) return;
    try {
      // 优先服务端 SSR（与 JSON 报表同口径）；端点不可用时回落浏览器端渲染。
      let svg: string;
      try {
        svg = await getEfficiencySVG(days, unit);
      } catch {
        svg = efficiencySVG(rep);
      }
      const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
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

  // 档位分布（issue #5 评估项）：三套正交档位各自一行；空串已由后端归一 default。
  const modeLine = (label: string, list?: ModeCountView[]) =>
    list && list.length > 0 ? (
      <Space size={4} wrap>
        <Typography.Text type="secondary" style={{ fontSize: 11, width: 32 }}>{label}</Typography.Text>
        {list.map((m) => (
          <Tag key={m.value} style={{ fontSize: 11, marginInlineEnd: 0 }}>
            {m.value} · {m.sessions}
          </Tag>
        ))}
      </Space>
    ) : null;
  const hasModes = Boolean(rep && (rep.conv_modes?.length || rep.policy_modes?.length || rep.thinking_modes?.length));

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
            <CardExpandModal title="效能" render={() => <EfficiencyCard isAdmin={isAdmin} />} />
            <Segmented size="small" value={days} onChange={(v) => setDays(Number(v))} options={[7, 30, 90].map((d) => ({ value: d, label: `${d}天` }))} />
            <Segmented size="small" value={unit} onChange={(v) => setUnit(v as 'day' | 'week' | 'month')} options={[...UNIT_OPTIONS]} />
            <Button size="small" onClick={() => void doExport()} disabled={!rep}>导出 SVG</Button>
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
        {hasModes && (
          <div style={{ marginTop: 10, borderTop: '1px solid var(--fn-border-secondary)', paddingTop: 8 }}>
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              档位分布（窗口全量；三套档位语义正交，只回答用了多少，不作收敛依据）
            </Typography.Text>
            <Space orientation="vertical" size={2} style={{ marginTop: 4, width: '100%' }}>
              {modeLine('对话', rep?.conv_modes)}
              {modeLine('放行', rep?.policy_modes)}
              {modeLine('推理', rep?.thinking_modes)}
            </Space>
          </div>
        )}
      </Card>
    </div>
  );
}