// RSI 改进任务工作台（M5-C2，spec §7.3）：问题 → 修改稿 → 回放验证 → 小范围试用 →
// 发布 → 观察/回滚 的治理面。全端点 admin-only；推进表单按目标态动态收必填闸：
//   → verifying 草稿引用；→ trial 回放验证运行；→ published 版本+线上哈希；→ rolled_back 原因。
// 后端状态机闭集/并发 CAS 在 rsi.Svc（前端只做入口提示，不重复判定合法性——非法迁移
// 仍由后端 409 收敛，避免两端各写一份状态机漂移）。
import { App as AntApp, Button, Descriptions, Drawer, Form, Input, Modal, Select, Space, Table, Tag, Timeline, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { advanceRSITask, createRSITask, getRSITask, listRSITasks, listRSITransitions, type RSITaskView, type RSITransitionView } from '../../api/rsi';
import { errMsg } from '../../api/client';
import { EmptyState, ErrorState } from '../shared/StateViews';
import { MetricCards } from '../shared/MetricCards';
import { fmtDateTime } from '../../utils/datetime';

// 展示词表（后端闭集 model/rsi_task.go 的镜像；颜色只是视觉分档）。
const STATE_META: Record<string, { label: string; color: string }> = {
  proposed: { label: '提议', color: 'default' },
  drafting: { label: '起草中', color: 'blue' },
  verifying: { label: '验证中', color: 'gold' },
  trial: { label: '试用中', color: 'cyan' },
  published: { label: '已发布', color: 'green' },
  observing: { label: '观察期', color: 'purple' },
  rolled_back: { label: '已回滚', color: 'red' },
  cancelled: { label: '已取消', color: 'default' },
};

// 目标类型词表（expert|skill|chain）。
const KIND_META: Record<string, string> = { expert: '专家', skill: '技能', chain: '工作流' };

// 版本核对三态（#21）：unknown=当前资产无法计算哈希（不冒充一致）。
const VERSION_STATE_META: Record<string, { label: string; color: string }> = {
  match: { label: '一致', color: 'green' },
  drifted: { label: '已漂移', color: 'red' },
  unknown: { label: '无法核对', color: 'default' },
};

// 下一态候选（仅辅助入口；合法性以上游闭集为准）。观察期通过收口回 published。
export const RSI_TRANSITIONS: Record<string, string[]> = {
  proposed: ['drafting', 'cancelled'],
  drafting: ['verifying', 'cancelled'],
  verifying: ['trial', 'drafting', 'cancelled'],
  trial: ['published', 'drafting', 'cancelled'],
  published: ['observing', 'rolled_back'],
  observing: ['published', 'rolled_back'],
};

// 「待我决策」= 流程停在人工闸口的在途态：验证后是否试用、试用后是否发布、
// 观察期收口或回滚（LoopForge evolution 的 decide bucket 语义镜像）。
export const RSI_DECIDE_STATES = ['verifying', 'trial', 'observing'];

type CreateForm = {
  title: string;
  problem?: string;
  target_kind: string;
  target_ref: string;
  trial_scope?: string;
};

type AdvanceForm = {
  to: string;
  draft_ref?: string;
  verify_eval_run_id?: string;
  trial_scope?: string;
  published_version?: string;
  live_hash?: string;
  rollback_reason?: string;
};

function stateTag(state: string) {
  const meta = STATE_META[state] ?? { label: state, color: 'default' };
  return <Tag color={meta.color}>{meta.label}</Tag>;
}

export function RSIView() {
  const { message } = AntApp.useApp();
  const [rows, setRows] = useState<RSITaskView[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [advancing, setAdvancing] = useState<RSITaskView | null>(null);
  const [advanceBusy, setAdvanceBusy] = useState(false);
  const [createForm] = Form.useForm<CreateForm>();
  const [advanceForm] = Form.useForm<AdvanceForm>();
  // 详情抽屉（frontend #8）：此前 getRSITask 全仓无消费，页面上只能看到表格截断的
  // 版本/哈希。详情面只读（推进仍走弹窗，状态机合法性单源在后端）。
  const [detail, setDetail] = useState<RSITaskView | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  // 状态迁移时间线（#8 审计）：与详情同拉，失败不阻断详情主字段。
  const [history, setHistory] = useState<RSITransitionView[]>([]);
  // 列表过滤（LoopForge evolution 面板语言）：关键词 + 状态 + 目标类型 + 「待我决策」快捷。
  // 全为客户端过滤：RSI list 端点已有全量行，无需新增请求/参数。
  const [q, setQ] = useState('');
  const [stateFilter, setStateFilter] = useState<string>();
  const [kindFilter, setKindFilter] = useState<string>();
  const [onlyDecide, setOnlyDecide] = useState(false);

  const openDetail = async (row: RSITaskView) => {
    setDetailLoading(true);
    try {
      const [d, h] = await Promise.all([
        getRSITask(row.id),
        listRSITransitions(row.id).catch(() => ({ items: [] })),
      ]);
      setDetail(d);
      setHistory(h.items ?? []);
    } catch (e) {
      message.error(errMsg(e, '详情加载失败'));
    } finally {
      setDetailLoading(false);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await listRSITasks();
      setRows(r.items ?? []);
      setLoadError('');
    } catch (e) {
      setLoadError(errMsg(e, '改进任务加载失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const doCreate = async () => {
    try {
      const v = await createForm.validateFields();
      setCreating(true);
      await createRSITask({
        title: v.title.trim(),
        problem: v.problem?.trim() ?? '',
        target_kind: v.target_kind,
        target_ref: v.target_ref.trim(),
        trial_scope: v.trial_scope?.trim() || undefined,
      });
      setCreateOpen(false);
      createForm.resetFields();
      message.success('已创建改进任务');
      await load();
    } catch (e) {
      if ((e as { errorFields?: unknown })?.errorFields) return; // 表单校验失败
      message.error(errMsg(e, '创建失败'));
    } finally {
      setCreating(false);
    }
  };

  const openAdvance = (row: RSITaskView) => {
    setAdvancing(row);
    advanceForm.resetFields();
    advanceForm.setFieldsValue({ to: RSI_TRANSITIONS[row.state]?.[0] });
  };

  const doAdvance = async () => {
    if (!advancing) return;
    const taskID = advancing.id;
    try {
      const v = await advanceForm.validateFields();
      setAdvanceBusy(true);
      await advanceRSITask({
        task_id: advancing.id,
        to: v.to,
        draft_ref: v.draft_ref?.trim() || undefined,
        verify_eval_run_id: v.verify_eval_run_id?.trim() || undefined,
        trial_scope: v.trial_scope?.trim() || undefined,
        published_version: v.published_version?.trim() || undefined,
        live_hash: v.live_hash?.trim() || undefined,
        rollback_reason: v.rollback_reason?.trim() || undefined,
      });
      setAdvancing(null);
      message.success('已推进');
      await load();
      // 详情抽屉开着同一任务 ⇒ 时间线同步刷新（刚落的留痕立即可见）。
      if (detail?.id === taskID) {
        const [d, h] = await Promise.all([
          getRSITask(taskID),
          listRSITransitions(taskID).catch(() => ({ items: [] })),
        ]);
        setDetail(d);
        setHistory(h.items ?? []);
      }
    } catch (e) {
      if ((e as { errorFields?: unknown })?.errorFields) return;
      message.error(errMsg(e, '推进失败'));
    } finally {
      setAdvanceBusy(false);
    }
  };

  const columns: ColumnsType<RSITaskView> = [
    {
      title: '改进任务', width: 300,
      render: (_, r) => (
        <div>
          <Typography.Text strong>{r.title}</Typography.Text>
          {r.problem && (
            <div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>{r.problem}</Typography.Text>
            </div>
          )}
        </div>
      ),
    },
    {
      title: '目标', width: 240,
      render: (_, r) => (
        <Space size={4}>
          <Tag>{KIND_META[r.target_kind] ?? r.target_kind}</Tag>
          <span className="mono" style={{ fontSize: 12 }}>{r.target_ref}</span>
        </Space>
      ),
    },
    { title: '状态', dataIndex: 'state', width: 100, render: (s: string) => stateTag(s) },
    {
      title: '版本/哈希', width: 180,
      render: (_, r) =>
        r.published_version ? (
          <span className="mono" style={{ fontSize: 12 }}>
            {r.published_version}
            {r.live_hash ? ` @ ${r.live_hash.slice(0, 8)}` : ''}
          </span>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        ),
    },
    { title: '更新时间', dataIndex: 'updated_at', width: 170, render: (v?: string) => fmtDateTime(v) },
    {
      title: '操作', width: 160,
      render: (_, r) => (
        <Space size={4}>
          <Button size="small" onClick={() => void openDetail(r)}>详情</Button>
          {RSI_TRANSITIONS[r.state]?.length ? (
            <Button size="small" type="primary" onClick={() => openAdvance(r)}>推进</Button>
          ) : (
            <Typography.Text type="secondary">终态</Typography.Text>
          )}
        </Space>
      ),
    },
  ];

  const currentTo = Form.useWatch('to', advanceForm);

  // 聚合指标（LoopForge design.md RSI 面板语言）：按生命周期分组计数，页面一眼看
  // 「改进是否在流动」；全部来自既有 list 数据，不新增请求。
  const inFlight = rows.filter((r) => ['proposed', 'drafting', 'verifying', 'trial'].includes(r.state)).length;
  const observing = rows.filter((r) => r.state === 'observing').length;
  const published = rows.filter((r) => r.state === 'published').length;
  const rolledBack = rows.filter((r) => r.state === 'rolled_back').length;
  const decideCount = rows.filter((r) => RSI_DECIDE_STATES.includes(r.state)).length;
  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (onlyDecide && !RSI_DECIDE_STATES.includes(r.state)) return false;
      if (stateFilter && r.state !== stateFilter) return false;
      if (kindFilter && r.target_kind !== kindFilter) return false;
      if (kw) {
        const hay = `${r.title} ${r.problem ?? ''} ${r.target_ref}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [rows, q, stateFilter, kindFilter, onlyDecide]);

  return (
    <div className="page">
      <MetricCards
        items={[
          { key: 'inflight', label: '进行中', value: inFlight, tone: inFlight > 0 ? 'warn' : 'neutral', hint: '提议 / 起草 / 验证 / 试用' },
          { key: 'decide', label: '待我决策', value: decideCount, tone: decideCount > 0 ? 'warn' : 'neutral', hint: '待试用 / 待发布 / 观察期收口或回滚' },
          { key: 'observing', label: '观察中', value: observing, hint: '发布后观察期（可回滚）' },
          { key: 'published', label: '已发布', value: published, tone: published > 0 ? 'ok' : 'neutral', hint: '线上生效' },
          { key: 'rolled', label: '已回滚', value: rolledBack, tone: rolledBack > 0 ? 'bad' : 'neutral', hint: '失败改进需复盘' },
        ]}
      />
      <Space style={{ marginBottom: 12 }} wrap>
        <Button type="primary" onClick={() => setCreateOpen(true)}>新建改进任务</Button>
        <Button onClick={() => void load()} loading={loading}>刷新</Button>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          提议 → 起草 → 验证 → 试用 → 发布 → 观察；验证需修改稿、试用需回放运行、发布登记版本与线上哈希（drift 判定锚）。
        </Typography.Text>
      </Space>
      <Space style={{ marginBottom: 12 }} wrap>
        <Input.Search
          allowClear placeholder="搜索标题/问题/目标资产" style={{ width: 240 }}
          value={q} onChange={(e) => setQ(e.target.value)}
        />
        <Select
          allowClear placeholder="状态" style={{ width: 120 }} value={stateFilter}
          onChange={setStateFilter}
          options={Object.entries(STATE_META).map(([k, m]) => ({ value: k, label: m.label }))}
        />
        <Select
          allowClear placeholder="目标类型" style={{ width: 120 }} value={kindFilter}
          onChange={setKindFilter}
          options={Object.entries(KIND_META).map(([k, label]) => ({ value: k, label }))}
        />
        <Tag.CheckableTag checked={onlyDecide} onChange={setOnlyDecide}>
          待我决策 {decideCount}
        </Tag.CheckableTag>
        {(q || stateFilter || kindFilter || onlyDecide) && (
          <Button
            size="small" type="link"
            onClick={() => { setQ(''); setStateFilter(undefined); setKindFilter(undefined); setOnlyDecide(false); }}
          >
            清除筛选
          </Button>
        )}
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          共 {filtered.length}/{rows.length} 条
        </Typography.Text>
      </Space>
      {loadError && rows.length === 0 ? (
        <ErrorState title="改进任务加载失败" error={loadError} onRetry={() => void load()} />
      ) : rows.length === 0 && !loading ? (
        <EmptyState title="暂无改进任务" hint="从问题实据建档，修改稿经验证/试用后再发布；回滚需填写原因" />
      ) : (
        <Table
          size="small"
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={filtered}
          pagination={false}
          scroll={{ x: 1100 }}
          locale={{ emptyText: <EmptyState title="无匹配改进任务" hint="调整关键词/状态/类型筛选，或清除筛选查看全部" /> }}
        />
      )}

      <Drawer
        size={560}
        open={detail != null}
        onClose={() => setDetail(null)}
        title={detail ? `改进任务 #${detail.id}` : ''}
        loading={detailLoading}
      >
        {detail ? (
          <Space orientation="vertical" size={16} style={{ width: '100%' }}>
            <div>
              <Typography.Title level={5} style={{ marginTop: 0, marginBottom: 6 }}>{detail.title}</Typography.Title>
              <Space size={6} wrap>
                {stateTag(detail.state)}
                <Tag>{KIND_META[detail.target_kind] ?? detail.target_kind}</Tag>
                <Typography.Text code style={{ fontSize: 12 }}>{detail.target_ref}</Typography.Text>
              </Space>
            </div>
            <Descriptions
              size="small"
              column={1}
              bordered
              items={[
                { key: 'problem', label: '问题描述', children: detail.problem || '—' },
                {
                  key: 'draft', label: '修改稿引用',
                  children: detail.draft_ref
                    ? <Typography.Text copyable={{ text: detail.draft_ref }}>{detail.draft_ref}</Typography.Text>
                    : '—',
                },
                {
                  key: 'verify', label: '回放验证运行',
                  children: detail.verify_eval_run_id
                    ? <Typography.Text copyable={{ text: detail.verify_eval_run_id }}>{detail.verify_eval_run_id}</Typography.Text>
                    : '—',
                },
                { key: 'scope', label: '试用范围', children: detail.trial_scope || '—' },
                {
                  key: 'version', label: '发布版本',
                  children: detail.published_version
                    ? <Typography.Text copyable={{ text: detail.published_version }}>{detail.published_version}</Typography.Text>
                    : '—',
                },
                {
                  key: 'hash',
                  label: '线上内容哈希',
                  children: detail.live_hash
                    ? <Typography.Text className="mono" copyable={{ text: detail.live_hash }}>{detail.live_hash}</Typography.Text>
                    : '—',
                },
                {
                  key: 'version_state',
                  label: '版本核对',
                  children: (() => {
                    const m = VERSION_STATE_META[detail.version_state] ?? VERSION_STATE_META.unknown;
                    return (
                      <Space size={6}>
                        <Tag color={m.color}>{m.label}</Tag>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {detail.version_state === 'drifted'
                            ? '当前目标内容与发布时哈希不一致（可能有人绕过 RSI 直接改动）'
                            : detail.version_state === 'match'
                              ? '当前目标内容与发布时一致'
                              : '仅链目标可按内容哈希核对；专家/技能或目标缺失时无法核对'}
                        </Typography.Text>
                      </Space>
                    );
                  })(),
                },
                { key: 'rollback', label: '回滚原因', children: detail.rollback_reason || '—' },
                { key: 'creator', label: '创建人', children: detail.created_by || '—' },
                { key: 'created', label: '创建时间', children: fmtDateTime(detail.created_at) },
                { key: 'updated', label: '更新时间', children: fmtDateTime(detail.updated_at) },
              ]}
            />
            <div>
              <Typography.Title level={5} style={{ margin: '0 0 8px' }}>
                状态时间线（{history.length}）
              </Typography.Title>
              {history.length === 0 ? (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  暂无迁移留痕（该任务在 0.15.0 之前创建或推进；后续每次推进都会记录操作者与依据）。
                </Typography.Text>
              ) : (
                <Timeline
                  items={history.map((h) => ({
                    color: 'blue',
                    content: (
                      <div>
                        <Space size={6} wrap>
                          <Tag style={{ margin: 0 }}>{STATE_META[h.from_state]?.label ?? h.from_state}</Tag>
                          <span>→</span>
                          {stateTag(h.to_state)}
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {fmtDateTime(h.created_at)}
                            {h.actor ? ` · ${h.actor}` : ''}
                          </Typography.Text>
                        </Space>
                        {h.note ? (
                          <div style={{ fontSize: 12, marginTop: 2, color: 'var(--fn-text-secondary)' }}>{h.note}</div>
                        ) : null}
                      </div>
                    ),
                  }))}
                />
              )}
            </div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              状态机：提议 → 起草 → 验证 → 试用 → 发布 → 观察（回滚为终态）。推进动作仍走列表「推进」弹窗——
              修改稿/回放运行/版本+线上哈希/回滚原因按目标态强制。
            </Typography.Text>
          </Space>
        ) : null}
      </Drawer>

      <Modal
        title="新建改进任务"
        open={createOpen}
        onOk={() => void doCreate()}
        onCancel={() => setCreateOpen(false)}
        okText="创建"
        confirmLoading={creating}
        destroyOnHidden
      >
        <Form form={createForm} layout="vertical" preserve={false} initialValues={{ target_kind: 'expert' }}>
          <Form.Item name="title" label="标题" rules={[{ required: true, message: '请输入标题' }, { max: 200 }]}>
            <Input placeholder="如：提升 io-analysis 根因命中率" maxLength={200} />
          </Form.Item>
          <Form.Item name="problem" label="问题描述">
            <Input.TextArea rows={3} placeholder="触发改进的实据（可空）" maxLength={2000} />
          </Form.Item>
          <Form.Item name="target_kind" label="目标类型">
            <Select
              options={[
                { value: 'expert', label: '专家' },
                { value: 'skill', label: '技能' },
                { value: 'chain', label: '工作流' },
              ]}
            />
          </Form.Item>
          <Form.Item name="target_ref" label="目标资产" rules={[{ required: true, message: '请输入目标资产（slug）' }, { max: 128 }]}>
            <Input placeholder="如 specialists/io-analysis" maxLength={128} />
          </Form.Item>
          <Form.Item name="trial_scope" label="试用范围（可选）">
            <Input placeholder="team:ops | user:alice | global" maxLength={64} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={advancing ? `推进：${advancing.title}` : '推进'}
        open={advancing != null}
        onOk={() => void doAdvance()}
        onCancel={() => setAdvancing(null)}
        okText="确认推进"
        confirmLoading={advanceBusy}
        destroyOnHidden
      >
        <Form form={advanceForm} layout="vertical" preserve={false}>
          <Form.Item name="to" label="目标状态" rules={[{ required: true, message: '请选择目标状态' }]}>
            <Select
              options={(advancing ? RSI_TRANSITIONS[advancing.state] ?? [] : []).map((s) => ({
                value: s,
                label: STATE_META[s]?.label ?? s,
              }))}
            />
          </Form.Item>
          {currentTo === 'verifying' && (
            <Form.Item name="draft_ref" label="修改稿引用" rules={[{ required: true, message: '进入验证前必须有修改稿' }]}>
              <Input placeholder="如 expert@v2-draft" maxLength={128} />
            </Form.Item>
          )}
          {currentTo === 'trial' && (
            <>
              <Form.Item name="verify_eval_run_id" label="回放验证运行" rules={[{ required: true, message: '进入试用前必须有回放验证运行' }]}>
                <Input placeholder="eval run id" maxLength={64} />
              </Form.Item>
              <Form.Item name="trial_scope" label="试用范围（可选覆盖）">
                <Input placeholder="team:ops | user:alice | global" maxLength={64} />
              </Form.Item>
            </>
          )}
          {currentTo === 'published' && (
            <>
              <Form.Item name="published_version" label="发布版本" rules={[{ required: true, message: '发布必须提供版本' }]}>
                <Input placeholder="如 2026.12.1" maxLength={64} />
              </Form.Item>
              <Form.Item name="live_hash" label="线上内容哈希" rules={[{ required: true, message: '发布必须提供线上哈希（drift 锚）' }]}>
                <Input placeholder="发布时刻线上内容 sha256" maxLength={64} />
              </Form.Item>
            </>
          )}
          {currentTo === 'rolled_back' && (
            <Form.Item name="rollback_reason" label="回滚原因" rules={[{ required: true, message: '回滚必须填写原因' }]}>
              <Input.TextArea rows={2} placeholder="如：观察期成功率下降 10%" maxLength={512} />
            </Form.Item>
          )}
        </Form>
      </Modal>
    </div>
  );
}