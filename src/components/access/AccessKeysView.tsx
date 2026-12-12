// 访问密钥页（0.14.0，对齐 LoopForge access）：
// 个人访问密钥的自助生命周期——创建（明文仅展示一次）/ 列表（前缀+时效）/
// 撤销（立即失效）。密钥供外部脚本以 `Authorization: Bearer bqpat_…` 调平台 API，
// 权限按持有人**当前角色**解析（降权/停用/改密后旧密钥自动失效）。
//
// 安全边界（后端同款）：访问密钥不能管理访问密钥——本页请求必须来自登录态 JWT；
// 若用密钥打开本页，列表接口会 403，页面给出明确提示而不是空表。
import { Alert, App as AntApp, Button, Form, Input, Modal, Popconfirm, Select, Space, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { CopyOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useState } from 'react';
import { createAccessToken, listAccessTokens, revokeAccessToken, type AccessTokenView } from '../../api/access';
import { errMsg } from '../../api/client';
import { fmtDateTime } from '../../utils/datetime';
import { copyText } from '../../utils/clipboard';

const EXPIRES_OPTIONS = [
  { value: 7, label: '7 天' },
  { value: 30, label: '30 天' },
  { value: 90, label: '90 天' },
  { value: 365, label: '365 天' },
];

// 派生状态（撤销优先于到期）：有效 / 已过期 / 已撤销。
const tokenState = (r: AccessTokenView): { label: string; color: string } => {
  if (r.revoked_at) return { label: '已撤销', color: 'default' };
  if (r.expires_at && Date.parse(r.expires_at) <= Date.now()) return { label: '已过期', color: 'orange' };
  return { label: '有效', color: 'green' };
};

export function AccessKeysView() {
  const { message } = AntApp.useApp();
  const [rows, setRows] = useState<AccessTokenView[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ name: string; secret: string } | null>(null);
  const [form] = Form.useForm<{ name: string; expires_in_days: number }>();

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const r = await listAccessTokens(50);
      setRows(r.items ?? []);
    } catch (e) {
      setLoadError(errMsg(e, '访问密钥加载失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    form.setFieldsValue({ name: '', expires_in_days: 30 });
    setCreateOpen(true);
  };

  const doCreate = async () => {
    try {
      const v = await form.validateFields();
      setCreating(true);
      const r = await createAccessToken(v.name.trim(), v.expires_in_days);
      setCreateOpen(false);
      setCreated({ name: r.token.name, secret: r.secret });
      await load();
    } catch (e) {
      if ((e as { errorFields?: unknown })?.errorFields) return;
      message.error(errMsg(e, '创建失败'));
    } finally {
      setCreating(false);
    }
  };

  const doRevoke = async (r: AccessTokenView) => {
    try {
      await revokeAccessToken(r.id);
      message.success(`已撤销「${r.name}」`);
      await load();
    } catch (e) {
      message.error(errMsg(e, '撤销失败'));
    }
  };

  const copy = async (text: string) => {
    // 非 secure context（局域网 http 部署）下 navigator.clipboard 不存在 ⇒ 共用
    // clipboard 单源（copy 事件拦截 + 失败显形，批678 实弹口径）。
    try {
      await copyText(text);
      message.success('已复制');
    } catch {
      message.warning('复制失败，请手动选择文本');
    }
  };

  const columns: ColumnsType<AccessTokenView> = [
    { title: '名称', dataIndex: 'name', width: 180, ellipsis: true },
    {
      title: '密钥前缀',
      dataIndex: 'prefix',
      width: 170,
      render: (v: string) => <code>{v}…</code>,
    },
    {
      title: '状态',
      width: 100,
      render: (_, r) => {
        const s = tokenState(r);
        return <Tag color={s.color}>{s.label}</Tag>;
      },
    },
    { title: '创建时间', dataIndex: 'created_at', width: 170, render: (v: string) => fmtDateTime(v, '—') },
    {
      title: '到期时间',
      dataIndex: 'expires_at',
      width: 170,
      render: (v: string) => (
        <Tooltip title="到期后请求立即 401，需重新创建">
          <span>{fmtDateTime(v, '—')}</span>
        </Tooltip>
      ),
    },
    {
      title: '最近使用',
      dataIndex: 'last_used_at',
      width: 170,
      render: (v?: string) => (v ? fmtDateTime(v, '—') : <span style={{ color: 'var(--fn-text-tertiary)' }}>从未</span>),
    },
    {
      title: '操作',
      width: 90,
      render: (_, r) =>
        r.revoked_at ? (
          <span style={{ color: 'var(--fn-text-tertiary)' }}>—</span>
        ) : (
          <Popconfirm
            title={`撤销密钥「${r.name}」？`}
            description="撤销后立即失效且不可恢复；使用它的脚本会开始收到 401。"
            okText="撤销"
            okButtonProps={{ danger: true }}
            cancelText="取消"
            onConfirm={() => void doRevoke(r)}
          >
            <Button size="small" type="link" danger>
              撤销
            </Button>
          </Popconfirm>
        ),
    },
  ];

  const example = created
    ? `curl -H "Authorization: Bearer ${created.secret}" \\\n  ${window.location.origin}/api/v1/sessions`
    : '';

  return (
    <div className="page">
      <Space style={{ marginBottom: 8 }} wrap>
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
          新建密钥
        </Button>
        <Button size="small" icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
          刷新
        </Button>
        <span style={{ color: 'var(--fn-text-tertiary)', fontSize: 12 }}>
          明文仅在创建时展示一次；密钥只能操作自己的数据（按当前角色鉴权）
        </span>
      </Space>

      {loadError ? (
        <Alert
          type="error"
          showIcon
          title="访问密钥加载失败"
          description={
            loadError.includes('访问密钥不能管理访问密钥')
              ? '当前请求来自访问密钥本身：请用账号登录态打开本页（密钥不能再签发密钥）。'
              : loadError
          }
          style={{ marginBottom: 8 }}
        />
      ) : null}

      <Table
        size="small"
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={rows}
        pagination={false}
        locale={{ emptyText: '暂无访问密钥' }}
        scroll={{ x: 970 }}
      />

      <Modal
        title="新建访问密钥"
        open={createOpen}
        onOk={() => void doCreate()}
        onCancel={() => setCreateOpen(false)}
        okText="创建"
        confirmLoading={creating}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item
            name="name"
            label="名称"
            rules={[{ required: true, message: '请填写名称' }]}
            extra="用于识别用途，例如「CI 脚本」「Cursor」"
          >
            <Input placeholder="例如：CI 脚本" maxLength={64} />
          </Form.Item>
          <Form.Item name="expires_in_days" label="有效期" rules={[{ required: true, message: '请选择有效期' }]}>
            <Select options={EXPIRES_OPTIONS} />
          </Form.Item>
        </Form>
        <Alert type="warning" showIcon title="创建后请立即保存明文；关闭弹窗后无法再次查看。" />
      </Modal>

      <Modal
        title={`访问密钥已创建：${created?.name ?? ''}`}
        open={!!created}
        onCancel={() => setCreated(null)}
        footer={
          <Space>
            <Button onClick={() => setCreated(null)}>我已保存</Button>
          </Space>
        }
        width={620}
      >
        <Alert type="warning" showIcon title="这是明文唯一一次展示，请存入密码管理器；关闭后只能看到前缀。" style={{ marginBottom: 12 }} />
        <Typography.Text strong>密钥</Typography.Text>
        {/* addonAfter 已弃用（antd v6 → Space.Compact 范式，与 InputNumber 内部 legacy 路径同款）：
            block 保整行宽（原 Input width:100% 语义），addon 进 Space.Addon 承接边框/状态样式。 */}
        <Space.Compact block style={{ marginBottom: 12 }}>
          <Input readOnly value={created?.secret ?? ''} style={{ flex: 1, minWidth: 0 }} />
          <Space.Addon>
            <Button type="text" size="small" icon={<CopyOutlined />} onClick={() => void copy(created?.secret ?? '')}>
              复制
            </Button>
          </Space.Addon>
        </Space.Compact>
        <Typography.Text strong>调用示例</Typography.Text>
        <pre style={{ background: 'var(--fn-bg-secondary)', padding: 12, borderRadius: 6, whiteSpace: 'pre-wrap' }}>{example}</pre>
      </Modal>
    </div>
  );
}