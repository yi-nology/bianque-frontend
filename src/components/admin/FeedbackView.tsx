// 反馈列表页（admin 面，批次五百五十六 C；0.11.0 LoopForge feedback triage 对齐）：
// 诊断质量反馈的**读面 + 治理面**。报告卡能一键提交意见，管理侧在此查看并处理：
// status（open/resolved/dismissed）+ 处理人 + 处理备注，支持状态过滤。
// 数据面：GET /api/v1/feedback（PermFeedbackRead）/ POST /api/v1/feedback/:id/triage
// （PermFeedbackTriage；admin）。
//
// 列宽契约（承批次四百七十二）：弹性列必须给显式 width，否则窄容器里被压塌。
import { App as AntApp, Button, Form, Input, Modal, Select, Space, Table, Tag, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useCallback, useEffect, useState } from 'react';
import { listFeedback, triageFeedback, type FeedbackItemView } from '../../api/feedback';
import { errMsg } from '../../api/client';
import { fmtDateTime } from '../../utils/datetime';

// kind 文案映射：⚠️ 后端 kind 是 **string 不是联合类型**（生成件 types/api/feedback.ts
// 的 kind: string）⇒ 未知值不许崩、也不许假装认识它 ⇒ 原样显示 kind。
const kindText = (k: string): string => (k === 'helpful' ? '有帮助' : k === 'issue' ? '有问题' : k);
const kindColor = (k: string): string => (k === 'issue' ? 'orange' : k === 'helpful' ? 'green' : 'default');

// 治理态词表（后端闭集 open|resolved|dismissed；存量空串归一 open）。
// snoozed 为**派生展示态**（status=open 且 snooze_until 在未来），不作为存储值提交。
const STATUS_META: Record<string, { label: string; color: string }> = {
  open: { label: '待处理', color: 'orange' },
  snoozed: { label: '稍后处理', color: 'gold' },
  resolved: { label: '已处理', color: 'green' },
  dismissed: { label: '已忽略', color: 'default' },
};
const STORED_STATUSES = ['open', 'resolved', 'dismissed'] as const;
const normalizeStatus = (s?: string): string => (s && STORED_STATUSES.includes(s as never) ? s : 'open');
const isSnoozed = (r: FeedbackItemView): boolean =>
  normalizeStatus(r.status) === 'open' && !!r.snooze_until && Date.parse(r.snooze_until) > Date.now();
const viewStatus = (r: FeedbackItemView): string => (isSnoozed(r) ? 'snoozed' : normalizeStatus(r.status));
// 稍后截止 → 表单档位（1h/1d/7d）；取最近可用档，避免精度噪音。
const snoozeHoursOf = (r: FeedbackItemView): number => {
  if (!isSnoozed(r)) return 0;
  const hours = Math.ceil((Date.parse(r.snooze_until) - Date.now()) / 3_600_000);
  return hours > 72 ? 168 : hours > 12 ? 24 : 1;
};

type TriageForm = { status: string; assignee?: string; note?: string; snooze_hours?: number };

export function FeedbackView() {
  const { message } = AntApp.useApp();
  const [items, setItems] = useState<FeedbackItemView[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  const [target, setTarget] = useState<FeedbackItemView | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<TriageForm>();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await listFeedback(50, statusFilter);
      setItems(r.items ?? []);
    } catch (e) {
      message.error(errMsg(e, '反馈列表加载失败'));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, message]);

  useEffect(() => {
    void load();
  }, [load]);

  const openTriage = (r: FeedbackItemView) => {
    setTarget(r);
    form.setFieldsValue({
      status: normalizeStatus(r.status),
      assignee: r.assignee ?? '',
      note: r.triage_note ?? '',
      snooze_hours: snoozeHoursOf(r),
    });
  };

  const doTriage = async () => {
    if (!target) return;
    try {
      const v = await form.validateFields();
      setSaving(true);
      await triageFeedback(target.id, {
        status: v.status,
        assignee: v.assignee?.trim() ?? '',
        note: v.note?.trim() ?? '',
        snooze_hours: v.status === 'open' ? (v.snooze_hours ?? 0) : 0,
      });
      setTarget(null);
      message.success('已更新反馈处理状态');
      await load();
    } catch (e) {
      if ((e as { errorFields?: unknown })?.errorFields) return;
      message.error(errMsg(e, '更新失败'));
    } finally {
      setSaving(false);
    }
  };

  const columns: ColumnsType<FeedbackItemView> = [
    { title: '时间', dataIndex: 'created_at', width: 170, render: (v: string) => fmtDateTime(v, '—') },
    { title: '提交者', dataIndex: 'creator', width: 140, ellipsis: true },
    {
      title: '类型',
      dataIndex: 'kind',
      width: 100,
      render: (v: string) => <Tag color={kindColor(v)}>{kindText(v)}</Tag>,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 110,
      render: (_: string, r: FeedbackItemView) => {
        const meta = STATUS_META[viewStatus(r)];
        const tag = <Tag color={meta.color}>{meta.label}</Tag>;
        return isSnoozed(r) ? <Tooltip title={`稍后至 ${fmtDateTime(r.snooze_until)}`}>{tag}</Tooltip> : tag;
      },
    },
    { title: '备注', dataIndex: 'comment', width: 240, ellipsis: true },
    {
      title: '处理人',
      dataIndex: 'assignee',
      width: 120,
      ellipsis: true,
      render: (v?: string) => v || <span style={{ color: 'var(--fn-text-tertiary)' }}>—</span>,
    },
    {
      title: '处理备注',
      dataIndex: 'triage_note',
      width: 220,
      ellipsis: true,
      render: (v?: string) => v || <span style={{ color: 'var(--fn-text-tertiary)' }}>—</span>,
    },
    {
      title: '案例号',
      dataIndex: 'case_id',
      width: 140,
      ellipsis: true,
      // case_id 是后端回填的案例号（bq_case 侧）⇒ 与 session_id 并列，便于按案例溯源。
      render: (v: string) => (v ? <code>{v}</code> : '—'),
    },
    {
      title: '报告快照',
      dataIndex: 'report',
      width: 200,
      // report 是提交时的报告首段快照（可能很长）⇒ Tooltip 展示，不把整段铺开；
      // showTitle:false 关掉 antd 自带的 title，避免两层 tooltip 叠出。
      ellipsis: { showTitle: false },
      render: (v: string) =>
        v ? (
          <Tooltip title={v}>
            <span>{v}</span>
          </Tooltip>
        ) : (
          <span style={{ color: 'var(--fn-text-tertiary)' }}>—</span>
        ),
    },
    {
      title: '会话',
      dataIndex: 'session_id',
      width: 170,
      ellipsis: true,
      render: (v: string) => (v ? <code>{v}</code> : '—'),
    },
    {
      title: '操作',
      width: 90,
      render: (_, r) => (
        <Button size="small" type="link" onClick={() => openTriage(r)}>
          {viewStatus(r) === 'open' || viewStatus(r) === 'snoozed' ? '处理' : '更新'}
        </Button>
      ),
    },
  ];

  return (
    <div className="page">
      <Space style={{ marginBottom: 8 }} wrap>
        <Select
          allowClear placeholder="状态筛选" style={{ width: 130 }} value={statusFilter || undefined}
          onChange={(v) => setStatusFilter(v ?? '')}
          options={Object.entries(STATUS_META).map(([k, m]) => ({ value: k, label: m.label }))}
        />
        <Button size="small" onClick={() => void load()} loading={loading}>刷新</Button>
        {/* 上限提示（诚实面）：后端 limit 是**回落型**钳制（缺省 50；非正或 >200 回落 50）
            ⇒ 本页展示的是**最近 50 条**。不写这句，读者会把「50 条」当成「全部」。 */}
        <span style={{ color: 'var(--fn-text-tertiary)', fontSize: 12 }}>仅显示最近 50 条</span>
      </Space>
      <Table
        size="small"
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={items}
        pagination={false}
        locale={{ emptyText: '暂无反馈' }}
        scroll={{ x: 1590 }}
      />

      <Modal
        title={target ? `处理反馈 #${target.id}` : '处理反馈'}
        open={!!target}
        onOk={() => void doTriage()}
        onCancel={() => setTarget(null)}
        okText="保存"
        confirmLoading={saving}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="status" label="状态" rules={[{ required: true, message: '请选择状态' }]}>
            <Select options={STORED_STATUSES.map((k) => ({ value: k, label: STATUS_META[k].label }))} />
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.status !== b.status}>
            {({ getFieldValue }) =>
              getFieldValue('status') === 'open' ? (
                <Form.Item name="snooze_hours" label="稍后处理" extra="稍后期间不计入待处理列表；到点自动回到待处理">
                  <Select
                    options={[
                      { value: 0, label: '不稍后' },
                      { value: 1, label: '1 小时' },
                      { value: 24, label: '1 天' },
                      { value: 168, label: '7 天' },
                    ]}
                  />
                </Form.Item>
              ) : null
            }
          </Form.Item>
          <Form.Item name="assignee" label="处理人" extra="留空=未指派">
            <Input placeholder="用户名" maxLength={64} />
          </Form.Item>
          <Form.Item name="note" label="处理备注" extra="留空=清空备注">
            <Input.TextArea rows={3} placeholder="处理结论/后续动作" maxLength={2000} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}