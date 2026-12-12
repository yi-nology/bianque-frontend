// 定时任务页（spec 2026-09-11-automation；批610 卡片化，批616 打磨，批681 操作效率）：
// 状态筛选胶囊四态 + 搜索/排序/批量管理 + 卡片健康条（最近 5 次结果色点、连败 Tag）+
// 运行历史抽屉（复用 AutomationRunHistory）+ 调度 Tag 点击看未来 5 次（后端统一预览）。
// 数据面：workflowsStore（mount 无 loaded 则 loadAll；写操作 refreshAll 全量重拉）。
import {
  App as AntApp, Button, Card, Checkbox, Drawer, Dropdown, Input, Popover, Segmented, Select, Space,
  Spin, Tag, Tooltip, Typography,
} from 'antd';
import {
  CaretRightOutlined, ClockCircleOutlined, DownOutlined, MoreOutlined, PlusOutlined, ReloadOutlined,
} from '@ant-design/icons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import * as autoApi from '../../api/automations';
import type { AutomationExecOverviewView, AutomationView } from '../../types/api';
import { useWorkflowsStore } from '../../store/workflowsStore';
import { useAssetNav } from '../../store/assetNavStore';
import { errMsg } from '../../api/client';
import { confirmOnDisable } from '../shared/confirmOnDisable';
import { AUTOMATION_STATUS_TAG, entryPlain } from '../../utils/vocab';
import { fmtDateTime } from '../../utils/datetime';
import { summarizeAutomationSchedule } from '../../utils/scheduleRule';
import { describeCron } from '../../utils/cron';
import { fmtRelativeFuture } from '../../utils/datetime';
import { useWorkflowEditId } from '../workflows/workflowTab';
import { useAutomationDraftStore } from '../../store/automationDraftStore';
import { AutomationEditView } from './AutomationEditView';
import { AutomationRunHistory } from './AutomationRunHistory';
import { AUTOMATION_TEMPLATES } from './automationTemplates';
import { BianqueEmpty } from '../shared/BianqueEmpty';
import { MetricCards } from '../shared/MetricCards';
import {
  filterAutomations, healthDots, runBulk, sortAutomations,
  type AutomationSort, type HealthDot,
} from './automationListModel';

type StatusFilter = 'all' | 'active' | 'paused' | 'completed' | 'failed';

// 模块级运行中集合（批610）：防连点跨卡片共享——trigger 请求在途时重复点击直接忽略，
// 成功/失败后移除；后端 duplicate 语义经 errMsg 原样透出（toast 提示）。
const runningNow = new Set<string>();

// 健康色点（批681）：与 automationListModel.HealthDot 单源。
const DOT_META: Record<HealthDot, { color: string; label: string }> = {
  ok: { color: 'var(--fn-color-success)', label: '成功' },
  failed: { color: 'var(--fn-color-danger)', label: '失败' },
  review: { color: 'var(--fn-color-warning)', label: '待复核' },
  skipped: { color: 'var(--fn-text-quaternary)', label: '重叠跳过' },
  pending: { color: 'var(--fn-color-info)', label: '进行中' },
  enqueue: { color: 'var(--fn-color-danger)', label: '建会话失败' },
};

const SORT_OPTIONS: { value: AutomationSort; label: string }[] = [
  { value: 'next', label: '按下次运行' },
  { value: 'recent', label: '按最近运行' },
  { value: 'created', label: '按创建时间' },
  { value: 'title', label: '按标题' },
];

export function AutomationsView() {
  const { message, modal } = AntApp.useApp();
  const [editId, setEditId] = useWorkflowEditId();
  const [creating, setCreating] = useState(false);
  // 建议卡/链触发器草稿在途：进入新建编辑页（AutomationEditView mount 消费预填后 clear）。
  const draftExists = useAutomationDraftStore((s) => s.draft !== null);
  const showDraft = useAutomationDraftStore((s) => s.show);
  useEffect(() => {
    if (draftExists) setCreating(true);
  }, [draftExists]);
  // 状态筛选胶囊（批610 四态，status 单源；不再用 enabled 布尔）
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  // 立即运行在途镜像（批616）。⚠️ 必须声明在「切编辑页早退」之前：hooks 顺序固定。
  const [runPending, setRunPending] = useState<string[]>([]);
  // 操作效率面（批681）：搜索/排序/批量选择/运行历史抽屉。
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<AutomationSort>('next');
  const [bulkMode, setBulkMode] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [runsFor, setRunsFor] = useState<string | null>(null);

  const automations = useWorkflowsStore((s) => s.automations);
  const loading = useWorkflowsStore((s) => s.loading);
  const loaded = useWorkflowsStore((s) => s.loaded);
  const loadAll = useWorkflowsStore((s) => s.loadAll);
  const refreshAll = useWorkflowsStore((s) => s.refreshAll);
  const openSession = useAssetNav((s) => s.openSession);
  // 执行概览（0.12.0 LoopForge execution overview）：近 7 天拍级计数 + 上期成功率。
  const [exec, setExec] = useState<AutomationExecOverviewView | null>(null);
  const loadExec = useCallback(async () => {
    try {
      setExec(await autoApi.automationExecOverview(7));
    } catch {
      setExec(null); // 概览失败静默：规则列表主面不受影响
    }
  }, []);
  useEffect(() => {
    void loadExec();
  }, [loadExec]);
  const refreshAllAndExec = () => {
    void refreshAll();
    void loadExec();
  };

  useEffect(() => {
    if (!loaded) void loadAll();
  }, [loaded, loadAll]);

  const counts = useMemo(() => {
    const c: Record<Exclude<StatusFilter, 'all'>, number> = { active: 0, paused: 0, completed: 0, failed: 0 };
    for (const a of automations) {
      if (a.status === 'active') c.active += 1;
      else if (a.status === 'paused') c.paused += 1;
      else if (a.status === 'completed') c.completed += 1;
      else if (a.status === 'failed') c.failed += 1;
    }
    return c;
  }, [automations]);

  const filtered = useMemo(
    () => (statusFilter === 'all' ? automations : automations.filter((a) => a.status === statusFilter)),
    [automations, statusFilter],
  );
  // 搜索 + 排序（批681，纯函数在 automationListModel）。
  const visible = useMemo(
    () => sortAutomations(filterAutomations(filtered, query), sort),
    [filtered, query, sort],
  );

  // ── 页内编辑视图（新建=本地态不占 edit 参；编辑=hash edit 参驱动，深链可直达/后退）──
  if (creating || editId) {
    return (
      <AutomationEditView
        editingId={editId}
        onExit={() => {
          setCreating(false);
          if (editId) setEditId(null);
        }}
      />
    );
  }

  const runNow = (a: AutomationView) => {
    if (runningNow.has(a.id)) return;
    runningNow.add(a.id);
    // 在途镜像（批616）：Set 是同步去重，state 镜像驱动 spinner——点击立刻有视觉反馈。
    setRunPending((p) => (p.includes(a.id) ? p : [...p, a.id]));
    void autoApi
      .triggerAutomation(a.id)
      .then((res) => {
        message.success('已触发，正在编排');
        void refreshAll();
        openSession(res.session_id);
      })
      .catch((e) => message.error(errMsg(e, '触发失败'))) // duplicate/状态冲突：后端文案原样透出
      .finally(() => {
        runningNow.delete(a.id);
        setRunPending((p) => p.filter((x) => x !== a.id));
      });
  };

  const toggle = (a: AutomationView, enabled: boolean) => {
    const apply = () =>
      void autoApi
        .setAutomationEnabled(a.id, enabled)
        .then(() => {
          message.success(enabled ? `已启用「${a.title}」` : `已暂停「${a.title}」（已挂任务到点自动丢弃）`);
          void refreshAll();
        })
        .catch((e) => message.error(errMsg(e, '操作失败')));
    confirmOnDisable(modal, enabled, {
      title: `暂停「${a.title}」？`,
      content: '暂停后不再到点触发；历史保留，可随时恢复。',
      okText: '暂停',
    }, apply);
  };

  const remove = (a: AutomationView) => {
    modal.confirm({
      title: `删除「${a.title}」？`,
      content: '规则将被删除（运行历史保留可追溯）。此操作不可恢复。',
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () =>
        void autoApi
          .deleteAutomation(a.id)
          .then(() => {
            message.success('已删除');
            void refreshAll();
          })
          .catch((e) => message.error(errMsg(e, '删除失败'))),
    });
  };

  const statusMeta = (a: AutomationView) =>
    AUTOMATION_STATUS_TAG[a.status] ?? { color: 'default', label: a.status || '未知' };

  const openEdit = (a: AutomationView) => setEditId(a.id);

  // ── 批量管理（批681）：串行 + 汇总，不中断；completed 规则禁启停。──
  const selectable = (a: AutomationView, kind: 'pause' | 'resume' | 'delete'): boolean => {
    if (kind === 'delete') return true;
    if (a.status === 'completed') return false;
    return kind === 'pause' ? a.status === 'active' : a.status !== 'active';
  };

  const toggleSelected = (id: string, checked: boolean) => {
    setSelected((prev) => (checked ? [...new Set([...prev, id])] : prev.filter((x) => x !== id)));
  };

  const bulkAct = (kind: 'pause' | 'resume' | 'delete') => {
    const targets = visible.filter((a) => selected.includes(a.id) && selectable(a, kind));
    if (targets.length === 0) {
      message.warning('没有可执行该操作的已选任务');
      return;
    }
    const run = () => {
      const fn =
        kind === 'delete'
          ? (id: string) => autoApi.deleteAutomation(id)
          : kind === 'pause'
            ? (id: string) => autoApi.setAutomationEnabled(id, false)
            : (id: string) => autoApi.setAutomationEnabled(id, true);
      void runBulk(targets.map((a) => a.id), fn).then((res) => {
        message.success(`成功 ${res.ok} 条${res.failed ? `，失败 ${res.failed} 条` : ''}`);
        setSelected([]);
        setBulkMode(false);
        void refreshAll();
      });
    };
    if (kind === 'delete') {
      modal.confirm({
        title: `删除已选 ${targets.length} 条定时任务？`,
        content: '规则将被删除（运行历史保留可追溯）。此操作不可恢复。',
        okText: '删除',
        okButtonProps: { danger: true },
        cancelText: '取消',
        onOk: run,
      });
      return;
    }
    run();
  };

  const exitBulk = () => {
    setBulkMode(false);
    setSelected([]);
  };

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px' }}>
      <Space orientation="vertical" size={10} style={{ width: '100%' }}>
        {exec && (
          <MetricCards
            items={[
              { key: 'total', label: `${exec.days} 日执行`, value: exec.total, tone: 'neutral', hint: '全部拍（含跳过/pending）' },
              {
                key: 'rate', label: '成功率',
                value: `${Math.round(exec.success_rate * 100)}%`,
                tone: exec.success_rate >= 0.9 ? 'ok' : exec.success_rate >= 0.7 ? 'warn' : 'bad',
                hint: `上期 ${Math.round(exec.prev_success_rate * 100)}%`,
              },
              { key: 'failed', label: '失败', value: exec.failed, tone: exec.failed > 0 ? 'bad' : 'neutral', hint: 'failed / needs_review / 入队失败' },
              { key: 'skipped', label: '跳过', value: exec.skipped, tone: 'neutral', hint: '重叠跳过（正常去重）' },
            ]}
          />
        )}
        {/* 教育文案收敛为一行次级文字（批616）：治理承诺保留，不再占一整个 Alert 框 */}
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          到点自动创建会话（报障/巡检/查询/工作流）；编排、风险守门与审批链与手动发起完全一致——高危变更仍需人工批准。调度按服务器本地时区。
        </Typography.Text>
        <Space wrap>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>
            新建定时任务
          </Button>
          {/* 从模板新建（批620）：非空列表的模板入口——经草稿预填进编辑页，人工确认后才保存 */}
          <Dropdown
            trigger={['click']}
            menu={{
              items: AUTOMATION_TEMPLATES.map((t) => ({ key: t.key, label: t.title })),
              onClick: ({ key }) => {
                const t = AUTOMATION_TEMPLATES.find((x) => x.key === key);
                if (t) showDraft(t.draft);
              },
            }}
          >
            <Button icon={<DownOutlined />}>从模板新建</Button>
          </Dropdown>
          <Button icon={<ReloadOutlined />} onClick={refreshAllAndExec}>
            刷新
          </Button>
          <Input
            allowClear
            placeholder="搜索标题或指令"
            style={{ width: 200 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Select<AutomationSort>
            style={{ width: 140 }}
            value={sort}
            options={SORT_OPTIONS}
            onChange={setSort}
          />
          <Button
            type={bulkMode ? 'primary' : 'default'}
            onClick={() => (bulkMode ? exitBulk() : setBulkMode(true))}
          >
            批量管理
          </Button>
          <Segmented<StatusFilter>
            size="small"
            value={statusFilter}
            onChange={(v) => setStatusFilter(v)}
            options={[
              { label: `全部 ${automations.length}`, value: 'all' },
              { label: `运行中 ${counts.active}`, value: 'active' },
              { label: `已暂停 ${counts.paused}`, value: 'paused' },
              { label: `已完结 ${counts.completed}`, value: 'completed' },
              { label: `失败 ${counts.failed}`, value: 'failed' },
            ]}
          />
        </Space>
        {bulkMode && (
          <Space wrap data-testid="bulk-toolbar">
            <Typography.Text>已选 {selected.length}</Typography.Text>
            <Button size="small" onClick={() => setSelected(visible.map((a) => a.id))}>
              全选当前
            </Button>
            <Button size="small" onClick={() => setSelected([])}>
              清空选择
            </Button>
            <Button size="small" onClick={() => bulkAct('pause')}>
              暂停
            </Button>
            <Button size="small" onClick={() => bulkAct('resume')}>
              恢复
            </Button>
            <Button size="small" danger onClick={() => bulkAct('delete')}>
              删除
            </Button>
            <Button size="small" type="text" onClick={exitBulk}>
              退出批量
            </Button>
          </Space>
        )}
        <Spin spinning={loading && !loaded}>
          {visible.length === 0 ? (
            <div style={{ padding: '24px 8px' }}>
              <div style={{ display: 'grid', placeItems: 'center', gap: 4, marginBottom: automations.length === 0 ? 16 : 0 }}>
                <BianqueEmpty />
                <Typography.Text type="secondary">
                  {automations.length === 0
                    ? '还没有定时任务——从模板开始，或点「新建定时任务」'
                    : query.trim()
                      ? '没有匹配的定时任务'
                      : '该状态下暂无定时任务'}
                </Typography.Text>
              </div>
              {/* 模板目录（批618，对标 ZCode 模板区）：空态一键预填，人工确认后才保存 */}
              {automations.length === 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 10 }}>
                  {AUTOMATION_TEMPLATES.map((t) => (
                    <Card
                      key={t.key}
                      size="small"
                      hoverable
                      data-testid="automation-template"
                      styles={{ body: { padding: '10px 12px' } }}
                      onClick={() => showDraft(t.draft)}
                    >
                      <Space orientation="vertical" size={4}>
                        <b style={{ fontSize: 13 }}>{t.title}</b>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t.summary}</Typography.Text>
                        <Tag icon={<ClockCircleOutlined />} color="blue" style={{ marginInlineEnd: 0, width: 'fit-content' }}>
                          {describeCron(t.draft.cron_hint) ?? t.draft.cron_hint}
                        </Tag>
                      </Space>
                    </Card>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 10 }}>
              {visible.map((a) => {
                const st = statusMeta(a);
                const isActive = a.status === 'active';
                const dots = healthDots(a);
                return (
                  <Card key={a.id} size="small" styles={{ body: { padding: '10px 12px' } }}>
                    <Space orientation="vertical" size={6} style={{ width: '100%' }}>
                      {/* 标题行：批量勾选 + 状态胶囊 + 标题 + 团队/全局 + 操作 */}
                      <Space size={6} style={{ width: '100%', justifyContent: 'space-between' }}>
                        <Space size={6} wrap>
                          {bulkMode && (
                            <Checkbox
                              aria-label={`选择 ${a.title}`}
                              checked={selected.includes(a.id)}
                              onChange={(e) => toggleSelected(a.id, e.target.checked)}
                            />
                          )}
                          <Tag color={st.color} style={{ marginInlineEnd: 0 }}>{st.label}</Tag>
                          <b style={{ fontSize: 13 }}>{a.title}</b>
                          {a.team_id ? (
                            <Tooltip title="团队规则：本队成员可管理，到点产出的会话归属该团队">
                              <Tag color="geekblue" style={{ fontSize: 11, lineHeight: '16px' }}>团队 {a.team_id}</Tag>
                            </Tooltip>
                          ) : (
                            <Tooltip title="全局规则：仅管理员可管理，产出的会话为全局机器会话">
                              <Tag style={{ fontSize: 11, lineHeight: '16px' }}>全局</Tag>
                            </Tooltip>
                          )}
                        </Space>
                        <Space size={2}>
                          <Tooltip title={isActive ? '立即运行一拍' : '非运行中状态也可手动补一拍'}>
                            <Button
                              size="small"
                              type="text"
                              icon={<CaretRightOutlined />}
                              loading={runPending.includes(a.id)}
                              aria-label="立即运行"
                              onClick={() => runNow(a)}
                            />
                          </Tooltip>
                          <Dropdown
                            trigger={['click']}
                            menu={{
                              items: [
                                a.status === 'active'
                                  ? { key: 'pause', label: '暂停', onClick: () => toggle(a, false) }
                                  : {
                                      key: 'resume',
                                      label: a.status === 'failed' ? '重启（清失败留痕）' : '恢复',
                                      disabled: a.status === 'completed',
                                      onClick: () => toggle(a, true),
                                    },
                                { key: 'runs', label: '运行历史', onClick: () => setRunsFor(a.id) },
                                { key: 'edit', label: '编辑', onClick: () => openEdit(a) },
                                { key: 'delete', label: '删除', danger: true, onClick: () => remove(a) },
                              ],
                            }}
                          >
                            <Button size="small" type="text" icon={<MoreOutlined />} aria-label="更多操作" />
                          </Dropdown>
                        </Space>
                      </Space>
                      {/* 指令摘要（~80 字截断） */}
                      <Typography.Text type="secondary" style={{ fontSize: 12 }} ellipsis={{ tooltip: a.input }}>
                        {(a.input || '').length > 80 ? `${a.input.slice(0, 80)}…` : a.input || '（无指令）'}
                      </Typography.Text>
                      {/* 失败留痕（批608 last_error）：失败卡显形错误，不静默 */}
                      {a.status === 'failed' && a.last_error && (
                        <Typography.Text type="danger" style={{ fontSize: 12 }} ellipsis={{ tooltip: a.last_error }}>
                          {a.last_error}
                        </Typography.Text>
                      )}
                      {/* 调度摘要 + 目标/入口（批681：点击看未来 5 次，后端统一预览） */}
                      <Space size={6} wrap>
                        <Popover trigger="click" title="未来 5 次触发" content={<NextRuns a={a} />}>
                          <Tag icon={<ClockCircleOutlined />} color="blue" style={{ cursor: 'pointer', marginInlineEnd: 0 }}>
                            {summarizeAutomationSchedule(a)}
                          </Tag>
                        </Popover>
                        <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                          {entryPlain(a.entry, '巡检')}
                          {a.cluster ? ` @ K8s·${a.cluster}` : a.host ? ` @ ${a.host}` : ' @ localhost'}
                        </Typography.Text>
                      </Space>
                      {/* 健康条（批681）：最近 5 次结果色点 + 连败提示 */}
                      <Space size={8} wrap style={{ fontSize: 11 }}>
                        {dots.length === 0 ? (
                          <Typography.Text type="secondary">暂无运行</Typography.Text>
                        ) : (
                          <Tooltip title={`最近 ${dots.length} 次：${dots.map((d) => DOT_META[d].label).join(' / ')}`}>
                            <Space size={3} data-testid="health-dots">
                              {dots.map((d, i) => (
                                <span
                                  key={i}
                                  data-testid="health-dot"
                                  style={{
                                    width: 8,
                                    height: 8,
                                    borderRadius: 2,
                                    display: 'inline-block',
                                    background: DOT_META[d].color,
                                  }}
                                />
                              ))}
                            </Space>
                          </Tooltip>
                        )}
                        {a.consecutive_failures >= 2 && (
                          <Tag color="red" style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: '16px' }}>
                            连续失败 {a.consecutive_failures}
                          </Tag>
                        )}
                        {a.auto_pause_on_failure && (
                          <Tooltip title={`连续失败达 ${a.failure_threshold} 次自动暂停`}>
                            <Tag style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: '16px' }}>熔断开</Tag>
                          </Tooltip>
                        )}
                      </Space>
                      {/* 底部簿记：下次运行 / 已跑次数 / 最近会话 */}
                      <Space size={12} wrap style={{ fontSize: 11 }}>
                        <Tooltip title={a.next_run_at ? `绝对时间 ${fmtDateTime(a.next_run_at)}` : ''}>
                          <Typography.Text type="secondary">
                            下次运行：
                            {a.status === 'active' && a.next_run_at
                              ? fmtRelativeFuture(a.next_run_at) || fmtDateTime(a.next_run_at)
                              : '—'}
                          </Typography.Text>
                        </Tooltip>
                        <Typography.Text type="secondary">
                          已跑 {a.run_count}
                          {a.max_runs > 0 ? ` / ${a.max_runs}` : ''} 次
                        </Typography.Text>
                        {a.last_session_id && (
                          <Button
                            size="small"
                            type="link"
                            style={{ padding: 0, height: 16, fontSize: 11 }}
                            onClick={() => openSession(a.last_session_id)}
                          >
                            最近会话
                          </Button>
                        )}
                      </Space>
                    </Space>
                  </Card>
                );
              })}
            </div>
          )}
        </Spin>
      </Space>
      {/* 运行历史抽屉（批681）：列表直接看，不必进编辑页 */}
      <Drawer
        title="运行历史"
        size={760}
        open={runsFor !== null}
        onClose={() => setRunsFor(null)}
        destroyOnHidden
      >
        {runsFor && <AutomationRunHistory automationId={runsFor} onOpenSession={openSession} />}
      </Drawer>
    </div>
  );
}

// NextRuns 未来 5 次预览（批681）：cron 与 schedule_rule 统一走 previewCron——
// 调度数学单源在后端，前端不复制调度器。
function NextRuns({ a }: { a: AutomationView }) {
  const [times, setTimes] = useState<string[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let alive = true;
    const p = a.schedule_rule
      ? autoApi.previewCron('', JSON.stringify(a.schedule_rule))
      : autoApi.previewCron(a.cron_expr || '');
    void p
      .then((r) => {
        if (alive) setTimes(r.times);
      })
      .catch((e) => {
        if (alive) setErr(errMsg(e, '预览失败'));
      });
    return () => {
      alive = false;
    };
  }, [a.id]);
  if (err) return <Typography.Text type="danger" style={{ fontSize: 12 }}>{err}</Typography.Text>;
  if (times === null) return <Spin size="small" />;
  if (times.length === 0) {
    return <Typography.Text type="secondary" style={{ fontSize: 12 }}>无未来触发点</Typography.Text>;
  }
  return (
    <Space orientation="vertical" size={2}>
      {times.map((t) => (
        <Typography.Text key={t} style={{ fontSize: 12 }}>{fmtDateTime(t)}</Typography.Text>
      ))}
    </Space>
  );
}