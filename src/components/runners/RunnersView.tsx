// 执行机器页（M3-A，spec 2026-12-02-loopforge-full-lifecycle §5.1/§5A.6）：
// 三态机器名册（平台托管/个人绑定/项目共享）+ 在线态（心跳超时派生）+ 负载/并发上限 +
// 自动分配开关。管理面 admin-only；创建令牌仅一次性展示（库内只存 sha256）。
//
// 边界（M3-A 批次口径）：本页只管「登记」；run 派发通道随 M3-B 执行面接线。
import { App as AntApp, Badge, Button, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Switch, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useCallback, useEffect, useState } from 'react';
import { errMsg } from '../../api/client';
import { createRunner, deleteRunner, listRunners, updateRunner, type RunnerView } from '../../api/runners';
import { EmptyState, ErrorState } from '../shared/StateViews';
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

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await listRunners();
      setRows(r.items ?? []);
      setLoadError('');
    } catch (e) {
      setLoadError(errMsg(e, '执行机器加载失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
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

  const patch = async (r: RunnerView, body: { auto_assign?: boolean; enabled?: boolean }) => {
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

  const columns: ColumnsType<RunnerView> = [
    {
      title: '名称', dataIndex: 'name', ellipsis: true,
      render: (v: string, r) => (
        <Space size={6}>
          <span>{v}</span>
          {r.owner ? <Typography.Text type="secondary" style={{ fontSize: 11 }}>@{r.owner}</Typography.Text> : null}
          {r.team_id ? <Tag>{r.team_id}</Tag> : null}
        </Space>
      ),
    },
    {
      title: '类型', dataIndex: 'kind', width: 110,
      render: (k: string) => <Tag color={KIND_META[k]?.color}>{KIND_META[k]?.label ?? k}</Tag>,
    },
    {
      title: '在线', dataIndex: 'online', width: 90,
      render: (on: boolean) => (
        <Badge status={on ? 'success' : 'default'} text={on ? '在线' : '离线'} />
      ),
    },
    {
      title: '负载', width: 110,
      render: (_, r) => (
        <span className="mono">
          {r.load_running}/{r.concurrency_limit > 0 ? r.concurrency_limit : '∞'}
        </span>
      ),
    },
    {
      title: '自动分配', dataIndex: 'auto_assign', width: 100,
      render: (v: boolean, r) => (
        <Switch size="small" checked={v} disabled={!r.enabled} onChange={(next) => void patch(r, { auto_assign: next })} />
      ),
    },
    {
      title: '启用', dataIndex: 'enabled', width: 80,
      render: (v: boolean, r) => (
        <Switch size="small" checked={v} onChange={(next) => void patch(r, { enabled: next })} />
      ),
    },
    {
      title: '最近心跳', dataIndex: 'last_seen_at', width: 170,
      render: (v?: string) => (v ? fmtDateTime(v) : <Typography.Text type="secondary">从未上线</Typography.Text>),
    },
    {
      title: '操作', width: 130,
      render: (_, r) => (
        <Space size={4}>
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
        </Space>
      ),
    },
  ];

  return (
    <div className="page">
      <Space style={{ marginBottom: 12 }} wrap>
        <Button type="primary" onClick={() => setCreateOpen(true)}>登记执行机器</Button>
        <Button onClick={() => void load()} loading={loading}>刷新</Button>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          机器侧每 30s 心跳上报负载；90s 无心跳判离线（DB 时间戳单源）。自动分配优先级：项目共享 → 平台托管 → 个人绑定。
        </Typography.Text>
      </Space>
      {loadError && rows.length === 0 ? (
        <ErrorState title="执行机器加载失败" error={loadError} onRetry={() => void load()} />
      ) : rows.length === 0 && !loading ? (
        <EmptyState title="暂无执行机器" hint="登记后机器以一次性令牌接入（dial-out 心跳），未登记时任务回落本机执行" />
      ) : (
        <Table
          size="small"
          rowKey="runner_id"
          loading={loading}
          columns={columns}
          dataSource={rows}
          pagination={false}
          scroll={{ x: 1050 }}
        />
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