// 执行机器页（M3-A，spec 2026-12-02-loopforge-full-lifecycle §5.1/§5A.6）：
// 三态机器名册（平台托管/个人绑定/项目共享）+ 在线态（心跳超时派生）+ 负载/并发上限 +
// 自动分配开关。管理面 admin-only；创建令牌仅一次性展示（库内只存 sha256）。
//
// LoopForge runners 页对齐（0.10.0）：卡片网格 + 机队汇总 + 15s 轮询 + 卡内改并发/开关 +
// 搜索/类型筛选。仍不做安装向导/绑定码——bianque 无 runner 安装器与协议客户端，不伪造命令。
import { App as AntApp, Badge, Button, Form, Input, InputNumber, Modal, Popconfirm, Progress, Select, Space, Switch, Tag, Typography } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { errMsg } from '../../api/client';
import { createRunner, deleteRunner, listRunners, updateRunner, type RunnerView } from '../../api/runners';
import { EmptyState, ErrorState } from '../shared/StateViews';
import { MetricCards } from '../shared/MetricCards';
import { fmtDateTime } from '../../utils/datetime';

const KIND_META: Record<string, { label: string; color: string }> = {
  platform: { label: '平台托管', color: 'blue' },
  personal: { label: '个人绑定', color: 'purple' },
  project: { label: '项目共享', color: 'cyan' },
};

type CreateForm = {
  name: string;
  kind: string;
  owner?: string;
  team_id?: string;
  concurrency_limit?: number;
  auto_assign?: boolean;
};

export function RunnersView() {
  const { message } = AntApp.useApp();
  const [rows, setRows] = useState<RunnerView[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  // 一次性令牌弹窗：创建成功后展示一次（关闭即不可再取，丢失需重建机器）。
  const [tokenInfo, setTokenInfo] = useState<{ name: string; token: string } | null>(null);
  const [editing, setEditing] = useState<RunnerView | null>(null);
  const [form] = Form.useForm<CreateForm>();
  const [editForm] = Form.useForm<{ name: string; concurrency_limit?: number }>();
  // 机队视图过滤（LoopForge runners 搜索/类型筛选）。
  const [q, setQ] = useState('');
  const [kindFilter, setKindFilter] = useState<string>();

  // silent=true 用于 15s 轮询：不闪 loading、失败保留存量行（在线态刷新失败不拖垮页面）。
  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const r = await listRunners();
      setRows(r.items ?? []);
      setLoadError('');
    } catch (e) {
      if (!silent) setLoadError(errMsg(e, '执行机器加载失败'));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // 在线态/负载每 15s 刷新（心跳 30s、离线 90s；页面隐藏时跳过）。
  useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden) void load(true);
    }, 15000);
    return () => clearInterval(t);
  }, [load]);

  const doCreate = async () => {
    try {
      const v = await form.validateFields();
      setCreating(true);
      const r = await createRunner({
        name: v.name.trim(),
        kind: v.kind,
        owner: v.kind === 'personal' ? v.owner?.trim() || undefined : undefined,
        team_id: v.kind === 'project' ? v.team_id?.trim() || undefined : undefined,
        concurrency_limit: v.concurrency_limit ?? 0,
        auto_assign: v.auto_assign ?? false,
      });
      setCreateOpen(false);
      form.resetFields();
      setTokenInfo({ name: r.runner.name, token: r.token });
      message.success('已登记执行机器');
      await load();
    } catch (e) {
      if ((e as { errorFields?: unknown })?.errorFields) return; // 表单校验失败
      message.error(errMsg(e, '登记失败'));
    } finally {
      setCreating(false);
    }
  };

  const patch = async (r: RunnerView, body: { auto_assign?: boolean; enabled?: boolean; concurrency_limit?: number }) => {
    try {
      await updateRunner({ runner_id: r.runner_id, ...body });
      await load();
    } catch (e) {
      message.error(errMsg(e, '更新失败'));
    }
  };

  const doEdit = async () => {
    if (!editing) return;
    try {
      const v = await editForm.validateFields();
      await updateRunner({
        runner_id: editing.runner_id,
        name: v.name.trim(),
        concurrency_limit: v.concurrency_limit ?? 0,
      });
      setEditing(null);
      message.success('已保存');
      await load();
    } catch (e) {
      if ((e as { errorFields?: unknown })?.errorFields) return;
      message.error(errMsg(e, '保存失败'));
    }
  };

  const doDelete = async (r: RunnerView) => {
    try {
      await deleteRunner(r.runner_id);
      message.success('已删除执行机器');
      await load();
    } catch (e) {
      message.error(errMsg(e, '删除失败'));
    }
  };

  const openEdit = (r: RunnerView) => {
    setEditing(r);
    editForm.setFieldsValue({ name: r.name, concurrency_limit: r.concurrency_limit });
  };

  // 机队过滤（名称/属主/团队 + 类型）。
  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (kindFilter && r.kind !== kindFilter) return false;
      if (kw) {
        const hay = `${r.name} ${r.owner ?? ''} ${r.team_id ?? ''}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [rows, q, kindFilter]);

  // 机队汇总（LoopForge runners 顶部状态条语义）：在线/总量、负载/容量、参与自动分配数。
  const onlineCount = rows.filter((r) => r.online).length;
  const totalLoad = rows.reduce((s, r) => s + r.load_running, 0);
  const hasUnlimited = rows.some((r) => r.concurrency_limit <= 0);
  const totalCap = rows.reduce((s, r) => s + Math.max(0, r.concurrency_limit), 0);
  const autoCount = rows.filter((r) => r.auto_assign && r.enabled).length;
  const KIND_ORDER = ['platform', 'personal', 'project'];
  const grouped = KIND_ORDER
    .map((kind) => ({ kind, items: filtered.filter((r) => r.kind === kind) }))
    .filter((g) => g.items.length > 0);

  const capacityText = (r: RunnerView) => `${r.load_running}/${r.concurrency_limit > 0 ? r.concurrency_limit : '∞'}`;

  const renderCard = (r: RunnerView) => {
    const capped = r.concurrency_limit > 0;
    const pct = capped
      ? Math.min(100, Math.round((r.load_running / r.concurrency_limit) * 100))
      : (r.load_running > 0 ? 10 : 0);
    return (
      <div className="runner-card" key={r.runner_id}>
        <div className="runner-card-head">
          <div className="runner-card-title">
            <span className="runner-card-name" title={r.name}>{r.name}</span>
            <Space size={4} wrap>
              <Tag color={KIND_META[r.kind]?.color}>{KIND_META[r.kind]?.label ?? r.kind}</Tag>
              {r.owner ? <Typography.Text type="secondary" style={{ fontSize: 11 }}>@{r.owner}</Typography.Text> : null}
              {r.team_id ? <Tag>{r.team_id}</Tag> : null}
            </Space>
          </div>
          <Badge status={r.online ? 'success' : 'default'} text={r.online ? '在线' : '离线'} />
        </div>
        <div className="runner-card-load">
          <span className="mono">{capacityText(r)}</span>
          <Progress percent={pct} showInfo={false} size="small" status={r.online ? 'normal' : 'exception'} />
        </div>
        <div className="runner-card-meta">
          <span>最近心跳：{r.last_seen_at ? fmtDateTime(r.last_seen_at) : '从未上线'}</span>
        </div>
        <div className="runner-card-controls">
          <label className="runner-card-control">
            自动分配
            <Switch size="small" checked={r.auto_assign} disabled={!r.enabled} onChange={(next) => void patch(r, { auto_assign: next })} />
          </label>
          <label className="runner-card-control">
            启用
            <Switch size="small" checked={r.enabled} onChange={(next) => void patch(r, { enabled: next })} />
          </label>
          <label className="runner-card-control">
            并发
            <InputNumber
              size="small" min={0} max={1024} defaultValue={r.concurrency_limit}
              aria-label={`并发上限 ${r.name}`}
              onBlur={(e) => {
                const raw = (e.target as HTMLInputElement).value;
                if (raw === '') return;
                const v = Number(raw);
                if (Number.isFinite(v) && v !== r.concurrency_limit) void patch(r, { concurrency_limit: v });
              }}
            />
          </label>
        </div>
        <div className="runner-card-actions">
          <Button size="small" onClick={() => openEdit(r)}>编辑</Button>
          <Popconfirm
            title="删除该执行机器？"
            description="删除后机器立即无法心跳/领任务；需重新登记生成新令牌。"
            okText="删除"
            cancelText="取消"
            onConfirm={() => void doDelete(r)}
          >
            <Button size="small" danger>删除</Button>
          </Popconfirm>
        </div>
      </div>
    );
  };

  return (
    <div className="page">
      <MetricCards
        items={[
          { key: 'online', label: '在线机器', value: `${onlineCount}/${rows.length}`, tone: onlineCount > 0 ? 'ok' : 'neutral', hint: '30s 心跳 / 90s 判离线' },
          { key: 'load', label: '机队负载', value: `${totalLoad}/${hasUnlimited ? '∞' : totalCap}`, tone: 'neutral', hint: '运行中 / 并发上限（含 ∞ 不设限）' },
          { key: 'auto', label: '自动分配', value: `${autoCount} 台`, tone: autoCount > 0 ? 'ok' : 'warn', hint: '启用中且参与自动分配的机器' },
        ]}
      />
      <Space style={{ marginBottom: 12 }} wrap>
        <Button type="primary" onClick={() => setCreateOpen(true)}>登记执行机器</Button>
        <Button onClick={() => void load()} loading={loading}>刷新</Button>
        <Input
          allowClear prefix={<SearchOutlined />} placeholder="搜索名称/属主/团队"
          style={{ width: 220 }} value={q} onChange={(e) => setQ(e.target.value)}
        />
        <Select
          allowClear placeholder="类型" style={{ width: 120 }} value={kindFilter} onChange={setKindFilter}
          options={Object.entries(KIND_META).map(([k, m]) => ({ value: k, label: m.label }))}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          自动分配优先级：项目共享 → 平台托管 → 个人绑定；删除后需重新登记换令牌。
        </Typography.Text>
      </Space>
      {loadError && rows.length === 0 ? (
        <ErrorState title="执行机器加载失败" error={loadError} onRetry={() => void load()} />
      ) : rows.length === 0 && !loading ? (
        <EmptyState
          title="暂无执行机器"
          hint="登记后机器以一次性令牌接入（dial-out 心跳），未登记时任务回落本机执行"
          steps={[
            { title: '登记机器', text: '填名称与类型，生成一次性接入令牌' },
            { title: '机器接入', text: '目标机上用令牌 dial-out 建心跳，无需暴露端口' },
            { title: '派任务', text: '定时任务/会话执行面自动分配到该机器' },
          ]}
        >
          <Button type="primary" style={{ marginTop: 12 }} onClick={() => setCreateOpen(true)}>
            登记执行机器
          </Button>
        </EmptyState>
      ) : filtered.length === 0 ? (
        <EmptyState title="无匹配执行机器" hint="调整搜索词/类型筛选，或清除筛选查看全部" />
      ) : (
        <div className="runner-fleet">
          {grouped.map((g) => (
            <section key={g.kind} className="runner-kind">
              <div className="runner-kind-head">
                <Tag color={KIND_META[g.kind]?.color}>{KIND_META[g.kind]?.label ?? g.kind}</Tag>
                <span className="runner-kind-count">{g.items.length} 台</span>
              </div>
              <div className="runner-cards">{g.items.map(renderCard)}</div>
            </section>
          ))}
        </div>
      )}

      <Modal
        title="登记执行机器"
        open={createOpen}
        onOk={() => void doCreate()}
        onCancel={() => setCreateOpen(false)}
        okText="登记"
        confirmLoading={creating}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" preserve={false} initialValues={{ kind: 'platform', concurrency_limit: 0, auto_assign: true }}>
          <Form.Item name="name" label="机器名" rules={[{ required: true, message: '请输入机器名' }, { max: 128 }]}>
            <Input placeholder="如 runner-43-a" maxLength={128} />
          </Form.Item>
          <Form.Item name="kind" label="类型">
            <Select
              options={[
                { value: 'platform', label: '平台托管（回退档）' },
                { value: 'personal', label: '个人绑定（属主）' },
                { value: 'project', label: '项目共享（团队，自动分配优先）' },
              ]}
            />
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.kind !== b.kind}>
            {({ getFieldValue }) => {
              const kind = getFieldValue('kind') as string;
              if (kind === 'personal') {
                return (
                  <Form.Item name="owner" label="属主（缺省=当前管理员）">
                    <Input placeholder="username" />
                  </Form.Item>
                );
              }
              if (kind === 'project') {
                return (
                  <Form.Item name="team_id" label="归属团队" rules={[{ required: true, message: '项目共享机器必须指定团队' }]}>
                    <Input placeholder="team id" />
                  </Form.Item>
                );
              }
              return null;
            }}
          </Form.Item>
          <Form.Item name="concurrency_limit" label="并发上限（0=不设限）">
            <InputNumber min={0} max={1024} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="auto_assign" label="参与自动分配" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="机器令牌（仅显示一次）"
        open={!!tokenInfo}
        onCancel={() => setTokenInfo(null)}
        footer={<Button type="primary" onClick={() => setTokenInfo(null)}>我已保存</Button>}
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          机器 <b>{tokenInfo?.name}</b> 的心跳令牌，仅在本次显示；服务端只存 sha256，丢失需删除机器后重新登记。
        </Typography.Paragraph>
        <Typography.Paragraph copyable={{ text: tokenInfo?.token }} code style={{ wordBreak: 'break-all' }}>
          {tokenInfo?.token}
        </Typography.Paragraph>
      </Modal>

      <Modal
        title={`编辑机器 · ${editing?.name ?? ''}`}
        open={!!editing}
        onOk={() => void doEdit()}
        onCancel={() => setEditing(null)}
        okText="保存"
        destroyOnHidden
      >
        <Form form={editForm} layout="vertical" preserve={false}>
          <Form.Item name="name" label="机器名" rules={[{ required: true, message: '请输入机器名' }, { max: 128 }]}>
            <Input maxLength={128} />
          </Form.Item>
          <Form.Item name="concurrency_limit" label="并发上限（0=不设限）">
            <InputNumber min={0} max={1024} style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}