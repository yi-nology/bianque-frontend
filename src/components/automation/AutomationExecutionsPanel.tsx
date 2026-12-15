// 定时任务 · 执行记录（LoopForge「执行记录」Tab 对齐）：
// 全局拍级簿记面——不按单条任务进抽屉，而是把当前账号可见的全部拍集中成一张表；
// 概览四卡（执行/成功率/失败/跳过）来自 /automations/exec-overview，列表来自
// /automations/runs（automation_id 空缺省=服务端按可见规则集过滤）。
// 搜索/状态筛选为客户端过滤（接口无 q/status 参数），数据量=最近 100 拍。
import { App as AntApp, Button, Card, Input, Segmented, Select, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import * as autoApi from '../../api/automations';
import type { AutomationExecOverviewView, AutomationRunView, AutomationView } from '../../types/api';
import { errMsg } from '../../api/client';
import { fmtDateTime } from '../../utils/datetime';
import { AUTOMATION_OUTCOME_TAG, RUN_STATUS_TAG } from '../../utils/vocab';
import { useWorkflowsStore } from '../../store/workflowsStore';
import { useAssetNav } from '../../store/assetNavStore';
import { MetricCards } from '../shared/MetricCards';
import { BianqueEmpty } from '../shared/BianqueEmpty';
import { isLateRun } from './automationListModel';

type ExecFilter = 'all' | 'failed' | 'pending' | 'succeeded' | 'skipped';

const FILTER_OPTIONS: { value: ExecFilter; label: string }[] = [
  { value: 'all', label: '全部状态' },
  { value: 'failed', label: '失败' },
  { value: 'pending', label: '待回写' },
  { value: 'succeeded', label: '成功' },
  { value: 'skipped', label: '重叠跳过' },
];

function execMatches(r: AutomationRunView, filter: ExecFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'skipped') return r.status === 'skipped_overlap';
  if (filter === 'pending') return !r.outcome && r.status !== 'skipped_overlap' && r.status !== 'failed_enqueue';
  if (filter === 'failed') return r.outcome === 'failed' || r.outcome === 'needs_review' || r.status === 'failed_enqueue';
  return r.outcome === 'succeeded';
}

export function AutomationExecutionsPanel() {
  const { message } = AntApp.useApp();
  const openSession = useAssetNav((s) => s.openSession);
  const automations = useWorkflowsStore((s) => s.automations);
  const loadAll = useWorkflowsStore((s) => s.loadAll);
  const loaded = useWorkflowsStore((s) => s.loaded);
  const [runs, setRuns] = useState<AutomationRunView[]>([]);
  const [exec, setExec] = useState<AutomationExecOverviewView | null>(null);
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState(7);
  const [filter, setFilter] = useState<ExecFilter>('all');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!loaded) void loadAll();
  }, [loaded, loadAll]);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const [runsRes, overview] = await Promise.all([
          autoApi.listAutomationRuns('', 100, 0),
          autoApi.automationExecOverview(days).catch(() => null),
        ]);
        setRuns(runsRes.runs ?? []);
        setExec(overview);
      } catch (e) {
        if (!silent) message.error(errMsg(e, '执行记录加载失败'));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [days, message],
  );

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(true), 5000);
    return () => clearInterval(t);
  }, [load]);

  const titleOf = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of automations as AutomationView[]) map.set(a.id, a.title);
    return (id: string) => map.get(id) || id;
  }, [automations]);

  const visible = useMemo(() => {
    const kw = query.trim().toLowerCase();
    return runs.filter((r) => {
      if (!execMatches(r, filter)) return false;
      if (!kw) return true;
      return [titleOf(r.automation_id), r.automation_id, r.session_id, r.trace_id, r.error]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(kw));
    });
  }, [runs, filter, query, titleOf]);

  return (
    <div className="page page--column" style={{ flex: 1, minHeight: 0 }}>
      <div className="page--column-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {exec && (
          <MetricCards
            items={[
              { key: 'total', label: `${exec.days} 日执行`, value: exec.total, tone: 'neutral', hint: '全部拍（含跳过/pending）' },
              {
                key: 'rate',
                label: '成功率',
                value: `${Math.round(exec.success_rate * 100)}%`,
                tone: exec.success_rate >= 0.9 ? 'ok' : exec.success_rate >= 0.7 ? 'warn' : 'bad',
                hint: `上期 ${Math.round(exec.prev_success_rate * 100)}%`,
              },
              { key: 'failed', label: '失败', value: exec.failed, tone: exec.failed > 0 ? 'bad' : 'neutral', hint: 'failed / needs_review / 入队失败' },
              { key: 'skipped', label: '跳过', value: exec.skipped, tone: 'neutral', hint: '重叠跳过（正常去重）' },
            ]}
          />
        )}

        <Card
          size="small"
          title={`执行记录（最近 ${runs.length} 条）`}
        >
          {/* 筛选条单独一行（LF 执行记录卡对位）：标题只放计数，控件不挤占标题。 */}
          <div className="bq-exec-toolbar">
            <Input
              allowClear
              size="small"
              prefix={<SearchOutlined />}
              placeholder="搜索任务 / 会话 / Trace"
              style={{ width: 240 }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Select<ExecFilter>
              size="small"
              style={{ width: 120 }}
              value={filter}
              options={FILTER_OPTIONS}
              onChange={setFilter}
            />
            <Segmented
              size="small"
              value={days}
              onChange={(v) => setDays(v as number)}
              options={[7, 14, 30].map((n) => ({ label: `${n} 天`, value: n }))}
            />
            <Tooltip title="立即刷新">
              <Button size="small" icon={<ReloadOutlined />} onClick={() => void load()} aria-label="刷新执行记录" />
            </Tooltip>
          </div>
          <Table<AutomationRunView>
            size="small"
            rowKey="id"
            loading={loading}
            dataSource={visible}
            tableLayout="fixed"
            scroll={{ x: 860 }}
            pagination={{ pageSize: 15, showSizeChanger: false }}
            locale={{
              emptyText: (
                <div style={{ padding: '20px 0', display: 'grid', placeItems: 'center', gap: 4 }}>
                  <BianqueEmpty size="compact" />
                  <Typography.Text type="secondary">
                    {runs.length === 0 ? '还没有执行记录——定时任务到点或手动补跑后出现在这里' : '没有匹配的执行记录'}
                  </Typography.Text>
                </div>
              ),
            }}
            columns={[
              {
                title: '状态',
                dataIndex: 'status',
                width: 88,
                render: (v: string) => {
                  const m = RUN_STATUS_TAG[v];
                  return m ? <Tag color={m.color}>{m.label}</Tag> : <Tag>{v}</Tag>;
                },
              },
              {
                title: '任务',
                dataIndex: 'automation_id',
                width: 190,
                ellipsis: true,
                render: (v: string) => <span title={v}>{titleOf(v)}</span>,
              },
              {
                title: '触发时间',
                dataIndex: 'created_at',
                width: 146,
                render: (v: string, r) => (
                  <Space size={4}>
                    <span>{r.manual ? '手动' : fmtDateTime(r.fire_ts || v)}</span>
                    {isLateRun(r) && <Tag>补跑</Tag>}
                  </Space>
                ),
              },
              {
                title: '结果',
                dataIndex: 'outcome',
                width: 82,
                render: (v: string) => {
                  const m = AUTOMATION_OUTCOME_TAG[v];
                  return m ? <Tag color={m.color}>{m.label}</Tag> : <Typography.Text type="secondary">未回写</Typography.Text>;
                },
              },
              {
                title: '会话',
                dataIndex: 'session_id',
                width: 122,
                render: (v: string) =>
                  v ? (
                    <Button size="small" type="link" style={{ padding: 0 }} onClick={() => openSession(v)}>
                      {v.slice(0, 16)}
                      {v.length > 16 ? '…' : ''}
                    </Button>
                  ) : (
                    <Typography.Text type="secondary">—</Typography.Text>
                  ),
              },
              {
                title: 'Trace',
                dataIndex: 'trace_id',
                width: 110,
                render: (v?: string) =>
                  v ? (
                    <Typography.Text className="mono" style={{ fontSize: 12 }} copyable={{ text: v, tooltips: ['复制 Trace', '已复制'] }}>
                      {v.slice(0, 10)}…
                    </Typography.Text>
                  ) : (
                    <Typography.Text type="secondary">—</Typography.Text>
                  ),
              },
              { title: '说明', dataIndex: 'error', width: 120, ellipsis: true, render: (v: string) => v || '—' },
            ]}
          />
        </Card>
      </div>
    </div>
  );
}
