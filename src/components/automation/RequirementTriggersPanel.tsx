// 需求自动派发触发面板（LoopForge 定时任务「LOOP 触发」对齐，spec §6.3）：
// 每作用域（全局/团队）一份配置，按 cron 扫描选定状态、尚无关联会话（未跑过 LOOP）的
// 需求，用需求绑定模板优先/默认模板兜底派发一次 chain 运行。全局配置 admin-only；
// 团队配置本队成员或 admin 可管理；列表对普通用户呈现全局（只读）+ 本队配置。
import {
  Alert, App as AntApp, Button, Card, Checkbox, Form, Input, InputNumber, Modal,
  Select, Space, Spin, Switch, Tag, Tooltip, Typography,
} from 'antd';
import { PlusOutlined, ReloadOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { errMsg } from '../../api/client';
import { listChains } from '../../api/chains';
import { listTeams, myTeams } from '../../api/teams';
import {
  deleteRequirementTrigger,
  listRequirementTriggers,
  runRequirementTriggerNow,
  upsertRequirementTrigger,
  type RequirementTriggerRunView,
  type RequirementTriggerView,
  type UpsertRequirementTriggerReq,
} from '../../api/requirementTriggers';
import type { ChainTemplateView } from '../../types/api';
import { useAuthStore } from '../../store/authStore';
import { fmtDateTime } from '../../utils/datetime';
import { describeCron } from '../../utils/cron';
import { EmptyState, ErrorState } from '../shared/StateViews';
import { MetricCards } from '../shared/MetricCards';

const STATUS_LABEL: Record<string, { label: string; color: string }> = {
  open: { label: '待处理', color: 'default' },
  in_progress: { label: '处理中', color: 'processing' },
};

const LAST_STATUS_META: Record<string, { label: string; color: string }> = {
  success: { label: '成功', color: 'success' },
  partial: { label: '部分成功', color: 'warning' },
  failed: { label: '失败', color: 'error' },
};

type ScopeOption = 'global' | 'team';

interface EditForm {
  scope: ScopeOption;
  team_id?: string;
  enabled: boolean;
  cron_expr: string;
  statuses: string[];
  chain_slug?: string;
  max_dispatch: number;
}

function scopeLabel(row: Pick<RequirementTriggerView, 'team_id'>): string {
  return row.team_id ? `团队 · ${row.team_id}` : '全局配置';
}

function cronLabel(expr: string): string {
  const d = describeCron(expr.trim());
  return d ? `${d}（${expr.trim()}）` : `自定义 cron（${expr.trim()}）`;
}

export function RequirementTriggersPanel() {
  const { message, modal } = AntApp.useApp();
  const role = useAuthStore((s) => s.role);
  const isAdmin = role === 'admin';
  const [rows, setRows] = useState<RequirementTriggerView[]>([]);
  const [chains, setChains] = useState<ChainTemplateView[]>([]);
  const [teamOptions, setTeamOptions] = useState<{ value: string; label: string }[]>([]);
  const [myTeamSlugs, setMyTeamSlugs] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<RequirementTriggerView | null>(null);
  const [saving, setSaving] = useState(false);
  const [runningId, setRunningId] = useState<number | null>(null);
  const [lastRun, setLastRun] = useState<RequirementTriggerRunView | null>(null);
  const [form] = Form.useForm<EditForm>();
  const scopeWatch = Form.useWatch('scope', form);
  const cronWatch = Form.useWatch('cron_expr', form);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [tr, ch] = await Promise.all([
        listRequirementTriggers(),
        listChains().catch(() => ({ chains: [] as ChainTemplateView[] })),
      ]);
      setRows(tr.items ?? []);
      setChains((ch.chains ?? []).filter((c) => c.enabled));
      setLoadError('');
    } catch (e) {
      setLoadError(errMsg(e, '触发配置加载失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (role === 'anonymous') return;
    void load();
  }, [load, role]);

  // 团队候选：admin 拉全量名册；普通用户仅 myTeams（管理面/表单范围都不越权）。
  useEffect(() => {
    if (role === 'anonymous') return;
    let alive = true;
    if (isAdmin) {
      void listTeams()
        .then((r) => {
          if (!alive) return;
          setTeamOptions((r.items ?? []).map((t) => ({ value: t.slug, label: `${t.name}（${t.slug}）` })));
        })
        .catch(() => alive && setTeamOptions([]));
    } else {
      void myTeams()
        .then((r) => {
          if (!alive) return;
          const slugs = r.slugs ?? [];
          setMyTeamSlugs(slugs);
          setTeamOptions(slugs.map((s) => ({ value: s, label: s })));
        })
        .catch(() => alive && setTeamOptions([]));
    }
    return () => {
      alive = false;
    };
  }, [role, isAdmin]);

  const chainOptions = useMemo(
    () => chains.map((c) => ({ value: c.slug, label: `${c.name || c.slug}（${c.slug}）` })),
    [chains],
  );

  const canManage = useCallback(
    (row: Pick<RequirementTriggerView, 'team_id'>) => {
      if (isAdmin) return true;
      return !!row.team_id && myTeamSlugs.includes(row.team_id);
    },
    [isAdmin, myTeamSlugs],
  );

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({
      scope: isAdmin ? 'global' : 'team',
      team_id: isAdmin ? undefined : myTeamSlugs[0] ?? undefined,
      enabled: true,
      cron_expr: '0 9 * * *',
      statuses: ['open'],
      chain_slug: undefined,
      max_dispatch: 10,
    });
    setEditorOpen(true);
  };

  const openEdit = (row: RequirementTriggerView) => {
    setEditing(row);
    form.resetFields();
    form.setFieldsValue({
      scope: row.team_id ? 'team' : 'global',
      team_id: row.team_id || undefined,
      enabled: row.enabled,
      cron_expr: row.cron_expr,
      statuses: row.statuses ?? ['open'],
      chain_slug: row.chain_slug || undefined,
      max_dispatch: row.max_dispatch || 10,
    });
    setEditorOpen(true);
  };

  const save = async () => {
    let v: EditForm;
    try {
      v = await form.validateFields();
    } catch {
      return; // 表单校验失败留在弹窗
    }
    const teamID = v.scope === 'global' ? '' : (v.team_id ?? '').trim();
    const payload: UpsertRequirementTriggerReq = {
      team_id: teamID,
      enabled: !!v.enabled,
      cron_expr: v.cron_expr.trim(),
      statuses: v.statuses ?? [],
      chain_slug: v.chain_slug ?? '',
      max_dispatch: v.max_dispatch ?? 10,
    };
    setSaving(true);
    try {
      await upsertRequirementTrigger(payload);
      message.success('已保存触发配置');
      setEditorOpen(false);
      await load();
    } catch (e) {
      message.error(errMsg(e, '保存触发配置失败'));
    } finally {
      setSaving(false);
    }
  };

  const doRun = async (row: RequirementTriggerView) => {
    setRunningId(row.id);
    try {
      const res = await runRequirementTriggerNow(row.id);
      setLastRun(res);
      if (res.status === 'failed') message.error(`扫描完成但派发失败：${res.error || '未知错误'}`);
      else if (res.status === 'partial') message.warning(`扫描 ${res.scanned} 条，派发 ${res.dispatched} 条（部分失败）`);
      else message.success(`扫描 ${res.scanned} 条，派发 ${res.dispatched} 条`);
      await load();
    } catch (e) {
      message.error(errMsg(e, '立即扫描失败'));
    } finally {
      setRunningId(null);
    }
  };

  const doDelete = (row: RequirementTriggerView) => {
    modal.confirm({
      title: `删除触发配置「${scopeLabel(row)}」？`,
      content: '删除后该作用域的定时自动派发停止；历史需求与已派发会话不受影响。',
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () =>
        void deleteRequirementTrigger(row.id)
          .then(() => {
            message.success('已删除触发配置');
            void load();
          })
          .catch((e) => message.error(errMsg(e, '删除失败'))),
    });
  };

  if (role === 'anonymous') {
    return (
      <Alert
        type="info"
        showIcon
        title="登录后可管理需求自动派发触发"
        description="触发配置按作用域（全局/团队）维护并按 cron 扫描待处理需求自动派发 LOOP。"
      />
    );
  }

  if (loadError && rows.length === 0 && !loading) {
    return <ErrorState title="触发配置加载失败" error={loadError} onRetry={() => void load()} />;
  }

  const enabledCount = rows.filter((r) => r.enabled).length;
  const totalDispatched = rows.reduce((n, r) => n + (r.last_dispatched || 0), 0);
  const cronHint = cronWatch?.trim() ? (describeCron(cronWatch.trim()) ?? '自定义 cron（5 字段：分 时 日 月 周，服务器本地时区）') : '';
  const scopeIsTeam = (scopeWatch ?? (isAdmin ? 'global' : 'team')) === 'team';

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px' }}>
      <Space orientation="vertical" size={12} style={{ width: '100%' }}>
        <MetricCards
          items={[
            { key: 'total', label: '触发配置', value: rows.length, tone: 'neutral', hint: '每作用域（全局/团队）一份' },
            { key: 'enabled', label: '已启用', value: enabledCount, tone: enabledCount > 0 ? 'ok' : 'neutral', hint: '到点自动扫描并派发' },
            { key: 'dispatched', label: '上次派发合计', value: totalDispatched, tone: 'neutral', hint: '各配置最近一次扫描的派发数' },
          ]}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          按 cron 扫描选定状态且尚无关联会话的需求（最久未更新优先），优先用需求绑定模板、兜底用默认模板派发一次 LOOP；单次最多派发 10 条。到点以最后保存人身份执行（治理链/审批与手动派发同源）。
        </Typography.Text>
        <Space wrap>
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新建触发配置</Button>
          <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>刷新</Button>
          {lastRun ? (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              最近扫描：{scopeLabel(lastRun.trigger)}
            </Typography.Text>
          ) : null}
        </Space>

        {lastRun ? (
          <Alert
            type={lastRun.status === 'success' ? 'success' : lastRun.status === 'partial' ? 'warning' : 'error'}
            showIcon
            closable
            onClose={() => setLastRun(null)}
            title={`立即扫描结果（${scopeLabel(lastRun.trigger)}）`}
            description={
              <div>
                <div>扫描 {lastRun.scanned} 条 · 派发 {lastRun.dispatched} 条 · 跳过 {lastRun.skipped} 条</div>
                {lastRun.error ? <div>错误/跳过原因：{lastRun.error}</div> : null}
                {lastRun.items?.length ? (
                  <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                    {lastRun.items.map((it) => (
                      <li key={it.requirement_id}>
                        需求 #{it.requirement_id} {it.title} → 会话 <span className="mono">{it.session_id}</span>（{it.chain_slug}）
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            }
          />
        ) : null}

        {loading && rows.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 24 }}><Spin /></div>
        ) : rows.length === 0 ? (
          <EmptyState
            title="还没有需求自动派发触发"
            hint="新建配置后，到点会按状态扫描未跑过 LOOP 的需求并自动派发绑定的工作流"
          >
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新建触发配置</Button>
          </EmptyState>
        ) : (
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            {rows.map((row) => {
              const manage = canManage(row);
              const lastMeta = row.last_status ? LAST_STATUS_META[row.last_status] : null;
              return (
                <Card
                  key={row.id}
                  size="small"
                  data-trigger-id={row.id}
                  title={
                    <Space size={8} wrap>
                      <b>{scopeLabel(row)}</b>
                      <Tag color={row.enabled ? 'success' : 'default'} style={{ marginInlineEnd: 0 }}>
                        {row.enabled ? '已启用' : '已停用'}
                      </Tag>
                      {(row.statuses ?? []).map((st) => (
                        <Tag key={st} style={{ marginInlineEnd: 0 }}>
                          {STATUS_LABEL[st]?.label ?? st}
                        </Tag>
                      ))}
                    </Space>
                  }
                  extra={
                    <Space size={6} wrap>
                      <Tooltip title={!manage ? '仅管理员或本队成员可操作' : '立即扫描一次（不改排期锚点）'}>
                        <Button
                          size="small"
                          icon={<ThunderboltOutlined />}
                          loading={runningId === row.id}
                          disabled={!manage}
                          onClick={() => void doRun(row)}
                        >
                          立即扫描
                        </Button>
                      </Tooltip>
                      {manage ? (
                        <>
                          <Button size="small" onClick={() => openEdit(row)}>编辑</Button>
                          <Button size="small" danger onClick={() => doDelete(row)}>删除</Button>
                        </>
                      ) : (
                        <Tag style={{ marginInlineEnd: 0 }}>只读</Tag>
                      )}
                    </Space>
                  }
                >
                  <Space orientation="vertical" size={6} style={{ width: '100%' }}>
                    <div style={{ fontSize: 13 }}>
                      排期 <span className="mono">{row.cron_expr}</span>
                      <Typography.Text type="secondary" style={{ marginLeft: 6, fontSize: 12 }}>
                        {cronLabel(row.cron_expr)}
                      </Typography.Text>
                      <span style={{ marginLeft: 12, color: 'var(--fn-text-secondary)', fontSize: 12 }}>
                        下次运行：{row.next_run_at ? fmtDateTime(row.next_run_at) : '—'}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--fn-text-secondary)' }}>
                      默认模板：{row.chain_slug || '未设（仅派发已绑定模板的需求）'} · 单次上限 {row.max_dispatch || 10} 条 · 最后保存人 {row.updated_by || '—'}
                    </div>
                    <div style={{ fontSize: 12 }}>
                      上次运行：{row.last_run_at ? fmtDateTime(row.last_run_at) : '从未运行'}
                      {lastMeta ? (
                        <Tag color={lastMeta.color} style={{ marginInlineStart: 8, marginInlineEnd: 0 }}>
                          {lastMeta.label}
                        </Tag>
                      ) : null}
                      <Typography.Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
                        扫描 {row.last_scanned} 条 · 派发 {row.last_dispatched} 条
                      </Typography.Text>
                    </div>
                    {row.last_error ? (
                      <Alert type={row.last_status === 'failed' ? 'error' : 'warning'} showIcon title={row.last_error} />
                    ) : null}
                  </Space>
                </Card>
              );
            })}
          </Space>
        )}
      </Space>

      <Modal
        title={editing ? `编辑触发配置 · ${scopeLabel(editing)}` : '新建触发配置'}
        open={editorOpen}
        onOk={() => void save()}
        onCancel={() => setEditorOpen(false)}
        okText="保存"
        confirmLoading={saving}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="scope" label="作用域">
            <Select
              disabled={!!editing || !isAdmin}
              options={[
                { value: 'global', label: '全局（影响所有团队/个人需求，仅管理员）' },
                { value: 'team', label: '团队（仅扫描所选团队的需求）' },
              ]}
            />
          </Form.Item>
          {scopeIsTeam ? (
            <Form.Item name="team_id" label="团队" rules={[{ required: true, message: '请选择团队' }]}>
              <Select
                showSearch
                optionFilterProp="label"
                placeholder="选择团队"
                disabled={!!editing}
                options={teamOptions}
                notFoundContent={isAdmin ? '暂无团队' : '你不属于任何团队'}
              />
            </Form.Item>
          ) : null}
          <Form.Item name="enabled" label="启用" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item
            name="cron_expr"
            label="触发排期（cron）"
            rules={[{ required: true, message: '请输入 cron 表达式' }]}
            extra={cronHint ? `解析：${cronHint}` : '5 字段：分 时 日 月 周（服务器本地时区），或 @daily/@every 简语'}
          >
            <Input placeholder="0 9 * * *" maxLength={64} />
          </Form.Item>
          <Form.Item
            name="statuses"
            label="扫描状态"
            rules={[{ required: true, message: '至少选择一个状态' }]}
          >
            <Checkbox.Group
              options={[
                { value: 'open', label: '待处理（open）' },
                { value: 'in_progress', label: '处理中（in_progress）' },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="chain_slug"
            label="默认工作流模板"
            extra="需求自身已绑定模板时优先用需求绑定；两者皆空的需求会被跳过"
          >
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="不设默认模板"
              options={chainOptions}
            />
          </Form.Item>
          <Form.Item
            name="max_dispatch"
            label="单次最多派发需求数"
            extra="1..10；按最久未更新优先；已有会话（跑过 LOOP）的需求不会重复派发"
          >
            <InputNumber min={1} max={10} style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
