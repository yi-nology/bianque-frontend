// 用量/成本报表卡（批次八十七，admin）：批次一百五十二起 Segmented 单表切换；
// 批次一百五十八扩四段（+按团队）+按日失败/时长列+模型均耗时/成本列+CSV 导出
// （当前段已加载数据客户端直出，零后端）。数据源 /overview/usage-report。
import { DownloadOutlined, SearchOutlined } from '@ant-design/icons';
import { CardExpandModal } from './CardExpandModal';
import { Button, Card, Input, Progress, Segmented, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useMemo, useState } from 'react';
import {
  getUsageReport, humanSize,
  type UsageCreatorRowView, type UsageDailyRowView, type UsageModelRowView, type UsageReportView, type UsageTeamRowView,
} from '../../api/usage';
import { buildUsageReportHTML, downloadCSV, fmtDurMin, toCSV } from '../../utils/overview';
import { useAuthStore } from '../../store/authStore';
import { toTeamOptions, useTeamInfos } from '../../hooks/useTeamInfos';

type ReportSeg = 'daily' | 'creator' | 'team' | 'model';

const SEG_OPTIONS: { label: string; value: ReportSeg }[] = [
  { label: '按日', value: 'daily' },
  { label: '按创建者', value: 'creator' },
  { label: '按团队', value: 'team' },
  { label: '按模型', value: 'model' },
];

// 当前段导出为 CSV（列随段走；转义/下载单源 utils/overview.ts）。
function exportCSV(seg: ReportSeg, report: UsageReportView): void {
  const stamp = new Date().toISOString().slice(0, 10);
  if (seg === 'daily') {
    downloadCSV(
      `用量报表-按日-${stamp}.csv`,
      toCSV(
        ['日期', '会话', '失败', '诊断时长', 'Tokens', '成本USD'],
        report.daily.map((d) => [d.date, d.sessions, d.failed ?? 0, Math.round(d.duration_min ?? 0), d.prompt_tokens + d.completion_tokens, d.cost_usd.toFixed(4)]),
      ),
    );
  } else if (seg === 'creator') {
    downloadCSV(
      `用量报表-按创建者-${stamp}.csv`,
      toCSV(
        ['创建者', '会话', 'Tokens', '成本USD'],
        report.by_creator.map((c) => [c.creator, c.sessions, c.prompt_tokens + c.completion_tokens, c.cost_usd.toFixed(4)]),
      ),
    );
  } else if (seg === 'team') {
    downloadCSV(
      `用量报表-按团队-${stamp}.csv`,
      toCSV(
        ['团队', '会话', 'Tokens', '成本USD'],
        (report.by_team ?? []).map((t) => [t.team, t.sessions, t.prompt_tokens + t.completion_tokens, t.cost_usd.toFixed(4)]),
      ),
    );
  } else {
    downloadCSV(
      `用量报表-按模型-${stamp}.csv`,
      toCSV(
        ['模型', '调用', '平均耗时ms', 'Tokens', '成本USD'],
        report.by_model.map((m) => [m.model, m.calls, m.avg_ms ?? 0, m.prompt_tokens + m.completion_tokens, (m.cost_usd ?? 0).toFixed(4)]),
      ),
    );
  }
}

// HTML 报告导出（LoopForge exportObsReport 对齐）：整窗报表 → 自包含单文件 HTML。
// 面向「分发给无平台账号的人」（邮件/归档）——CSV 面向二次加工，两种载体各管一边。
function exportReportHTML(report: UsageReportView): void {
  const blob = new Blob([buildUsageReportHTML(report)], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `扁鹊用量报告-${new Date().toISOString().slice(0, 10)}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function UsageReportCard({ isAdmin: adminProp }: { isAdmin: boolean }) {
  // 团队用量切片（批次二百四十四）：admin 全量+按团队筛选；团队长看本队（后端分档
  // 403 兜底）——卡可见面从 admin 放宽到「有团队身份者」，无权限拉取失败即静默隐藏。
  const role = useAuthStore((s) => s.role);
  const isAdmin = adminProp && role === 'admin';
  const teams = useTeamInfos(true);
  const [report, setReport] = useState<UsageReportView | null>(null);
  const [failed, setFailed] = useState(false);
  const [seg, setSeg] = useState<ReportSeg>('daily');
  const [teamSlug, setTeamSlug] = useState<string>('');
  const [creatorQ, setCreatorQ] = useState('');

  const canView = isAdmin || teams.length > 0;
  // 依赖**派生值**而非 teams 数组身份：数组身份随每次渲染变化 ⇒ 直接依赖它会让
  // effect 反复重拉（eslint exhaustive-deps 报的正是这个）。
  const scopeSlug = isAdmin ? teamSlug : teamSlug || teams[0]?.slug || '';
  useEffect(() => {
    if (!canView) return;
    void getUsageReport(7, scopeSlug)
      .then(setReport)
      .catch(() => setFailed(true)); // 非投影面失败静默（卡不出现即是语义）
  }, [canView, scopeSlug]);

  // 创建者排行（LoopForge usage by member）：按 tokens 降序 + 关键词过滤 + 占比条。
  const creatorTotalTokens = useMemo(
    () => (report?.by_creator ?? []).reduce((s, r) => s + r.prompt_tokens + r.completion_tokens, 0),
    [report],
  );
  const creatorRows = useMemo(() => {
    const kw = creatorQ.trim().toLowerCase();
    return (report?.by_creator ?? [])
      .filter((r) => !kw || r.creator.toLowerCase().includes(kw))
      .slice()
      .sort((a, b) => (b.prompt_tokens + b.completion_tokens) - (a.prompt_tokens + a.completion_tokens));
  }, [report, creatorQ]);

  if (!canView || failed) return null;

  const dayCols: ColumnsType<UsageDailyRowView> = [
    { title: '日期', dataIndex: 'date', width: 100 },
    { title: '会话', dataIndex: 'sessions', width: 60 },
    { title: '失败', width: 56, render: (_, r) => (r.failed ? <Typography.Text type="danger">{r.failed}</Typography.Text> : 0) },
    { title: '时长', width: 76, render: (_, r) => fmtDurMin(r.duration_min ?? 0) },
    { title: 'Tokens', width: 96, render: (_, r) => humanSize(r.prompt_tokens + r.completion_tokens) },
    { title: '成本', dataIndex: 'cost_usd', width: 84, render: (v: number) => (v > 0 ? `$${v.toFixed(4)}` : '—') },
  ];
  const creatorCols: ColumnsType<UsageCreatorRowView> = [
    { title: '创建者', dataIndex: 'creator', ellipsis: true },
    { title: '会话', dataIndex: 'sessions', width: 70 },
    { title: 'Tokens', width: 110, render: (_, r) => humanSize(r.prompt_tokens + r.completion_tokens) },
    {
      title: '占比', width: 120,
      render: (_, r) => {
        const t = r.prompt_tokens + r.completion_tokens;
        const pct = creatorTotalTokens > 0 ? Math.round((t / creatorTotalTokens) * 100) : 0;
        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Progress percent={pct} size="small" showInfo={false} style={{ width: 56, margin: 0 }} />
            <span className="mono" style={{ fontSize: 11 }}>{pct}%</span>
          </div>
        );
      },
    },
    { title: '成本', dataIndex: 'cost_usd', width: 84, render: (v: number) => (v > 0 ? `$${v.toFixed(4)}` : '—') },
  ];
  const teamCols: ColumnsType<UsageTeamRowView> = [
    { title: '团队', dataIndex: 'team', ellipsis: true },
    { title: '会话', dataIndex: 'sessions', width: 70 },
    { title: 'Tokens', width: 110, render: (_, r) => humanSize(r.prompt_tokens + r.completion_tokens) },
    { title: '成本', dataIndex: 'cost_usd', width: 84, render: (v: number) => (v > 0 ? `$${v.toFixed(4)}` : '—') },
  ];
  const modelCols: ColumnsType<UsageModelRowView> = [
    { title: '模型', dataIndex: 'model', ellipsis: true },
    { title: '调用', dataIndex: 'calls', width: 60 },
    // M5-A：未配价调用显形（≠ 免费模型）。CostUSD 全 0 但未配价 >0 的模型不能读成「免费」。
    {
      title: '未配价', width: 76,
      render: (_, r) => (r.unpriced_calls > 0 ? <Tag color="orange">{r.unpriced_calls}</Tag> : <Typography.Text type="secondary">—</Typography.Text>),
    },
    { title: '均耗时', width: 80, render: (_, r) => (r.avg_ms ? `${(r.avg_ms / 1000).toFixed(1)}s` : '—') },
    { title: 'Tokens', width: 96, render: (_, r) => humanSize(r.prompt_tokens + r.completion_tokens) },
    { title: '成本', dataIndex: 'cost_usd', width: 84, render: (v) => (v && v > 0 ? `$${v.toFixed(4)}` : '—') },
  ];
  // 无团队/模型数据（挂团会话/llm_usage 事件缺位）时该段收起——与旧条件渲染同语义。
  const options = SEG_OPTIONS.filter(
    (o) =>
      (o.value !== 'model' || (report?.by_model.length ?? 0) > 0) &&
      (o.value !== 'team' || (report?.by_team?.length ?? 0) > 0),
  );
  const active = options.some((o) => o.value === seg) ? seg : 'daily';

  const title = (
    <Typography.Text style={{ fontSize: 14 }}>
      用量与成本
      <Typography.Text type="secondary" style={{ fontSize: 11, marginInlineStart: 8 }}>
        近 {report?.days ?? 7} 天（会话聚合 + llm_usage 事件）
      </Typography.Text>
      {report && report.unpriced_calls > 0 ? (
        <Tag color="orange" style={{ marginInlineStart: 8 }}>
          未配价调用 {report.unpriced_calls}（成本缺口）
        </Tag>
      ) : null}
    </Typography.Text>
  );

  const teamSelector = (
    <Select
      size="small"
      style={{ minWidth: 150 }}
      value={isAdmin ? teamSlug : teamSlug || teams[0]?.slug || ''}
      onChange={(v) => setTeamSlug(v || '')}
      placeholder="团队切片"
      options={[
        ...(isAdmin ? [{ value: '', label: '全部团队' }] : []),
        ...toTeamOptions(teams).map((o) => ({ ...o, label: o.label })),
      ]}
      showSearch
      optionFilterProp="label"
    />
  );

  return (
    <Card
      size="small"
      title={title}
      extra={
        <Space size={8}>
          <CardExpandModal title="用量与成本" render={() => <UsageReportCard isAdmin={isAdmin} />} />
          {teams.length > 0 && teamSelector}
          {report && (
            <>
              <Button size="small" icon={<DownloadOutlined />} onClick={() => exportCSV(active, report)}>
                导出 CSV
              </Button>
              <Button size="small" icon={<DownloadOutlined />} onClick={() => exportReportHTML(report)}>
                导出 HTML 报告
              </Button>
            </>
          )}
        </Space>
      }
    >
      <Segmented size="small" block options={options} value={active} onChange={(v) => setSeg(v as ReportSeg)} style={{ marginBottom: 10 }} />
      {active === 'daily' && <Table size="small" rowKey="date" columns={dayCols} dataSource={report?.daily ?? []} pagination={false} />}
      {active === 'creator' && (
        <>
          <Input
            size="small" allowClear prefix={<SearchOutlined />} placeholder="搜索创建者"
            style={{ width: 200, marginBottom: 8 }} value={creatorQ}
            onChange={(e) => setCreatorQ(e.target.value)}
          />
          <Table size="small" rowKey="creator" columns={creatorCols} dataSource={creatorRows} pagination={false} />
        </>
      )}
      {active === 'team' && <Table size="small" rowKey="team" columns={teamCols} dataSource={report?.by_team ?? []} pagination={false} />}
      {active === 'model' && <Table size="small" rowKey="model" columns={modelCols} dataSource={report?.by_model ?? []} pagination={false} />}
    </Card>
  );
}
