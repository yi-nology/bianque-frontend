// 工作流编排面（批次一百七十二由诊断链页原地演化，spec 2026-09-18-chain-v2-workflow §9）：
// 自定义工作流列表（启停/触发徽标/运行/记录/编辑/删除）+ 画布编辑器（DAG 拓扑 + 属性面板 +
// YAML 直编 + 客户端预检/服务端校验）+ 触发弹窗（目标主机必填提示防 execute 静默落本机）
// + 触发器抽屉（定时触发/告警路由收拢）+ 运行记录（失败可重跑，admin 有评测回归入口）。
// 语义提醒：工作流可派发不可路由——触发只有手动 run / 定时触发器(entry=chain) / 告警路由。
import {
  Alert,
  App as AntApp,
  AutoComplete,
  Button,
  Collapse,
  Drawer,
  Dropdown,
  Input,
  Segmented,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  type MenuProps,
} from 'antd';
import {
  ApartmentOutlined,
  CaretRightOutlined,
  ClockCircleOutlined,
  CodeOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  ExperimentOutlined,
  HistoryOutlined,
  MoreOutlined,
  PlusOutlined,
  RedoOutlined,
  ReloadOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as chainsApi from '../../api/chains';
import * as autoApi from '../../api/automations';
import { useHostOptions } from '../../hooks/useHostOptions';
import type {
  AutomationView,
  ChainAlertRouteView,
  ChainRunView,
  ChainTemplateView,
  StaleChainImpactView,
} from '../../types/api';
import { useAssetNav } from '../../store/assetNavStore';
import { useSessionStore } from '../../store/sessionStore';
import { useChainDraftStore } from '../../store/chainDraftStore';
import { useAuthStore } from '../../store/authStore';
import { isLegacyChainYaml } from '../../utils/chainGraph';
import type { ChainSpecVM } from '../../utils/chainGraph';
import { collectWorkflowTriggers } from '../../utils/workflowTriggers';
import { CHAIN_ROUTE_STATUS } from '../../utils/vocab';
import { BianqueEmpty } from '../shared/BianqueEmpty';
import { SessionStatusTag } from '../shared/StatusTag';
import { errMsg } from '../../api/client';
import { fmtDateTime } from '../../utils/datetime';
import { costLabel, formatTokens } from '../../utils/usage';
import { useListResource } from '../../hooks/useListResource';
import { ChainVersionsDrawer } from './ChainVersionsDrawer';
import { ChainDagEditor } from './ChainDagEditor';
import { ChainCreateWizard } from './ChainCreateWizard';
import { CloneChainModal } from './CloneChainModal';
import { downloadChainYAML } from '../../utils/chainClone';
import { ChainTopologyDrawer } from './ChainTopologyDrawer';
import { RunDetailDrawer, type RunLike } from '../workflows/RunDetailDrawer';
import { ChainTriggersDrawer } from './ChainTriggersDrawer';
import { ChainEmbedModal } from './ChainEmbedModal';
import { chainEmbeddable } from '../../utils/extapiEmbed';
import { BuiltinFlowsStrip } from '../workflows/BuiltinFlowsStrip';
import { switchWorkflowTab } from '../workflows/workflowTab';

// 包声明工作流只读标记：created_by="pack:<包名>"（服务端 List 合并包链时打上）。
// 定义在包文件里——启停归包级插件启停，编辑/删除无意义；运行/记录照常。
const isPackChain = (t: ChainTemplateView): boolean => (t.created_by ?? '').startsWith('pack:');

// 失败/中断的运行可重跑（同链新会话，非会话级 rewind——与 checkpoint 边界一致）。
const RERUNNABLE = new Set(['failed', 'cancelled', 'timed_out']);

function AlertRoutesOverview({ routes }: { routes: ChainAlertRouteView[] }) {
  if (routes.length === 0) return null;
  const troubled = routes.some((r) => r.status === 'missing' || r.status === 'disabled');
  return (
    <Collapse
      size="small"
      ghost
      items={[
        {
          key: 'routes',
          label: (
            <Typography.Text style={{ fontSize: 12 }}>
              {troubled && '注意：'}告警 → 工作流路由总览（<b>{routes.length}</b> 条，自上而下首条命中生效）
              <Typography.Text type="secondary" style={{ fontSize: 11, marginLeft: 8 }}>
                管理：设置 → 事件源；conf 种子规则启动时同步入库
              </Typography.Text>
            </Typography.Text>
          ),
          children: routes.map((r, i) => {
            const st = CHAIN_ROUTE_STATUS[r.status] ?? { color: 'default', label: r.status };
            const cond = [
              r.severity && `档位 ${r.severity}`,
              r.source && `源 ${r.source}`,
              ...Object.entries(r.labels ?? {}).map(([k, v]) => `${k}=${v}`),
            ].filter(Boolean).join(' · ') || '任意告警';
            return (
              <Typography.Text key={i} style={{ fontSize: 12, display: 'block' }} className="mono">
                {i + 1}. {cond} → {r.chain} <Tag color={st.color} style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: '16px' }}>{st.label}</Tag>
              </Typography.Text>
            );
          }),
        },
      ]}
    />
  );
}

export function ChainsView() {
  const { message, modal } = AntApp.useApp();
  const [formOpen, setFormOpen] = useState(false);
  const [fullPage, setFullPage] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [autoFocusNl, setAutoFocusNl] = useState(false);
  const [editing, setEditing] = useState<ChainTemplateView | null>(null);
  const [runFor, setRunFor] = useState<ChainTemplateView | null>(null);
  // 版本抽屉（M4-B）：修订清单 + 发布/回滚/漂移。
  const [versionFor, setVersionFor] = useState<ChainTemplateView | null>(null);
  const [runInput, setRunInput] = useState('');
  const [runHost, setRunHost] = useState('');
  // 运行抽屉主机建议（名册单源 useHostOptions；抽屉开着才拉）
  const { hostAutoOptions } = useHostOptions(!!runFor);
  const [runsFor, setRunsFor] = useState<ChainTemplateView | null>(null);
  const [runs, setRuns] = useState<ChainRunView[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);
  // 运行历史「拓扑」直达：selectSession 让该会话事件流经 store（SSE+回放），抽屉实况渲染。
  // 不切页——工作流页保持挂载，抽屉关掉可继续看记录或「打开」进时间线。
  const [topoFor, setTopoFor] = useState<{ slug: string; sessionId: string } | null>(null);
  // 运行详情抽屉（frontend #6）：节点级状态/重跑。
  const [detailRun, setDetailRun] = useState<RunLike | null>(null);
  const [triggersFor, setTriggersFor] = useState<ChainTemplateView | null>(null);
  const [embedFor, setEmbedFor] = useState<ChainTemplateView | null>(null);
  // 复制工作流（LoopForge cloneWorkflow 对齐）：源模板行 + 现有 slug 去重依据。
  const [cloneFor, setCloneFor] = useState<ChainTemplateView | null>(null);
  const selectSession = useSessionStore((s) => s.selectSession);
  const openSession = useAssetNav((s) => s.openSession);
  const navigate = useAssetNav((s) => s.navigate);
  const isAdmin = useAuthStore((s) => s.role) === 'admin';
  const { rows, loading, refetch: fetchList } = useListResource<ChainTemplateView>(
    async () => (await chainsApi.listChains()).chains ?? [],
    '工作流清单加载失败',
  );
  // 子链节点候选：当前可见、非 v2、非自身的工作流（子链自环由前后端双查）。
  const chainOptions = useMemo(
    () =>
      rows
        .filter((r) => r.id !== editing?.id && !isLegacyChainYaml(r.spec_yaml))
        .map((r) => ({ value: r.slug, label: `${r.name}（${r.slug}）` })),
    [rows, editing?.id],
  );
  // v2 旧链集合（批622）：列表层显性标识「已退役」，并抑制运行/启停入口——
  // 否则用户点「运行」才在服务端吃错误（数据作废但操作面不该装得还能用）。
  const legacyIds = useMemo(
    () => new Set(rows.filter((t) => isLegacyChainYaml(t.spec_yaml)).map((t) => t.id)),
    [rows],
  );
  const existingSlugs = useMemo(() => rows.map((r) => r.slug), [rows]);

  // P2 卡片化（LF sops 资产列表图对位）：搜索+状态分段走客户端过滤（清单本就全量拉取）；
  // 统计行五卡自清单/触发器派生——零新接口、数字与下方卡片同源不会说两套话。
  const [q, setQ] = useState('');
  const [stateFilter, setStateFilter] = useState<'all' | 'on' | 'off'>('all');
  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return rows.filter((t) => {
      if (stateFilter === 'on' && !t.enabled) return false;
      if (stateFilter === 'off' && t.enabled) return false;
      if (!kw) return true;
      return `${t.name} ${t.slug} ${t.description ?? ''}`.toLowerCase().includes(kw);
    });
  }, [rows, q, stateFilter]);

  // 触发器徽标数据源：定时触发规则 + 告警路由（增强数据，拉取失败静默归空不当门禁）。
  const [schedules, setSchedules] = useState<AutomationView[]>([]);
  const [alertRoutes, setAlertRoutes] = useState<ChainAlertRouteView[]>([]);
  // 存量体检（批次四百六十八）：已启用但引用**未注册专家**的链——包被停用/专家下线
  // ⇒ 该链运行期瘫（派发被 Guard 拒，not_allowed）⇒ 此前零告警，只有运行期才爆。
  // admin 可见（运维级信息：哪些链当前跑不了）；拉取失败静默归空不当门禁。
  const [staleImpacts, setStaleImpacts] = useState<StaleChainImpactView[]>([]);
  const refetchTriggers = useCallback(() => {
    void autoApi.listAutomations().then((r) => setSchedules(r.automations ?? [])).catch(() => {});
    void chainsApi.getChainAlertRoutes().then((r) => setAlertRoutes(r.routes ?? [])).catch(() => {});
    void chainsApi
      .listStaleChainImpacts()
      .then((r) => setStaleImpacts(r.impacts ?? []))
      .catch(() => {});
  }, []);
  useEffect(() => {
    refetchTriggers();
  }, [refetchTriggers]);

  // 统计行五卡（须在 schedules/alertRoutes 声明后——memo 依赖它们）。
  const stats = useMemo(
    () => ({
      total: rows.length,
      enabled: rows.filter((t) => t.enabled).length,
      schedules: schedules.length,
      routes: alertRoutes.length,
      nodes: rows.reduce((s, t) => s + (t.node_count ?? 0), 0),
    }),
    [rows, schedules, alertRoutes],
  );

  // 自然语言创建（批次一百八十收敛进画布编辑器新建态，一百八十一追加两侧统一同构）：
  // 入口唯一化——「新建工作流」打开编辑器即见「用一句话创建」，与定时任务侧同款。

  // 专家页「生成操作流程链」草稿（P3）：视图条件渲染（切走即卸载），挂载时一次性
  // 取走——有草稿即开编辑器预填；无草稿零行为。编辑器关闭清 initial，防陈旧草稿
  // 污染后续「新建」。
  const [initialSpec, setInitialSpec] = useState<ChainSpecVM | null>(null);
  useEffect(() => {
    const d = useChainDraftStore.getState().takeDraft();
    if (d) {
      setEditing(null);
      setInitialSpec(d.spec);
      setAutoFocusNl(false);
      setFormOpen(true);
    }
  }, []);

  // 新建走 LoopForge 式三步向导（信息 → 起点 → 确认），向导产出草稿后进画布；
  // 直接打开画布的新建入口仍保留在向导内（AI/空白起点）。
  const openCreate = () => {
    setEditing(null);
    setWizardOpen(true);
  };
  const createFromWizard = (draft: { spec: ChainSpecVM; autoFocusNl: boolean }) => {
    setEditing(null);
    setInitialSpec(draft.spec);
    setAutoFocusNl(draft.autoFocusNl);
    setWizardOpen(false);
    setFormOpen(true);
  };

  const openEdit = (t: ChainTemplateView) => {
    setEditing(t);
    setInitialSpec(null);
    setAutoFocusNl(false);
    setFullPage(false);
    setFormOpen(true);
  };

  // ── 全页编辑深链（#/workflows/<chain_id>；LoopForge #/flow/<id> 对位）──
  // 列表数据到齐后解析一次；未知 id 清回列表。UI「编辑」仍走普通抽屉，
  // 抽屉内「全屏」再写 URL，避免每次编辑都改变地址。
  const deepLinkRef = useRef<string | null>(null);
  useEffect(() => {
    const m = /^#\/workflows\/([A-Za-z0-9_-]+)$/.exec(window.location.hash);
    if (!m) {
      deepLinkRef.current = null;
      return;
    }
    if (loading || rows.length === 0) return;
    const token = m[1];
    const target = rows.find((r) => r.id === token || r.slug === token);
    if (!target) {
      if (deepLinkRef.current !== token) {
        deepLinkRef.current = token;
        message.warning('工作流不存在或已删除');
        history.replaceState(null, '', '#/workflows');
      }
      return;
    }
    if (deepLinkRef.current === token && formOpen) return;
    deepLinkRef.current = token;
    setEditing(target);
    setInitialSpec(null);
    setAutoFocusNl(false);
    setFullPage(true);
    setFormOpen(true);
  }, [rows, loading, formOpen, message]);

  // 浏览器后退/手改 URL 离开深链时关闭全页编辑器（replaceState 不触发，无回环）。
  useEffect(() => {
    const onHash = (): void => {
      if (formOpen && deepLinkRef.current && !/^#\/workflows\//.test(window.location.hash)) {
        deepLinkRef.current = null;
        setFormOpen(false);
        setFullPage(false);
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [formOpen]);

  const closeEditor = () => {
    setFormOpen(false);
    setInitialSpec(null);
    setAutoFocusNl(false);
    setFullPage(false);
    if (/^#\/workflows\//.test(window.location.hash)) {
      deepLinkRef.current = null;
      history.replaceState(null, '', '#/workflows');
    }
  };
  const toggleFullPage = () => {
    if (!editing) return;
    setFullPage((f) => {
      const next = !f;
      history.replaceState(null, '', next ? `#/workflows/${editing.id}` : '#/workflows');
      deepLinkRef.current = next ? editing.id : null;
      return next;
    });
  };

  // 运行记录（entry=chain 会话，slug=pinned_expert 查询键）。
  const openRuns = (t: ChainTemplateView) => {
    setRunsFor(t);
    setRunsLoading(true);
    void chainsApi
      .getChainRuns(t.slug)
      .then((r) => setRuns(r.runs ?? []))
      .catch((e) => message.error(errMsg(e, '运行记录加载失败')))
      .finally(() => setRunsLoading(false));
  };

  const toggle = async (t: ChainTemplateView, enabled: boolean): Promise<void> => {
    try {
      await chainsApi.setChainEnabled(t.id, enabled);
      message.success(enabled ? `已启用（引擎视图已并入）` : '已停用（引擎视图已摘除）');
      fetchList();
    } catch (e) {
      message.error(errMsg(e, '启停失败'));
      fetchList();
    }
  };

  const remove = async (t: ChainTemplateView): Promise<void> => {
    try {
      await chainsApi.deleteChain(t.id);
      message.success('已删除');
      fetchList();
    } catch (e) {
      message.error(errMsg(e, '删除失败（启用中或被定时任务绑定时不可删）'));
    }
  };

  // 删除二次确认（批次四百六十九）：「删除」收进「更多」菜单后，点菜单项即触发——
  // 若不确认就删，等于把破坏性操作做成了单击（此前 Popconfirm 包按钮天然安全，
  // 收进菜单后这层保护会丢）。⇒ 菜单点击后用 modal.confirm 补回确认。
  const confirmDeleteFor = (t: ChainTemplateView): void => {
    modal.confirm({
      title: '确认删除该工作流？',
      content: `「${t.name}」删除后不可恢复；若它被定时任务或告警路由引用，删除会被服务端拒绝。`,
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => remove(t),
    });
  };

  const run = async (): Promise<void> => {
    if (!runFor || !runInput.trim()) {
      message.warning('请输入触发输入');
      return;
    }
    try {
      const r = await chainsApi.runChain(runFor.id, runInput, runHost.trim());
      message.success('已触发，正在打开会话时间线');
      setRunFor(null);
      setRunInput('');
      void selectSession(r.session_id);
    } catch (e) {
      message.error(errMsg(e, '触发失败'));
    }
  };

  // 导出 YAML：直接落盘当前列表行携带的定义（包链同样可用，不需再查 DB）。
  const exportChain = (t: ChainTemplateView): void => {
    if (!t.spec_yaml?.trim()) {
      message.warning('该工作流没有可导出的定义');
      return;
    }
    try {
      downloadChainYAML(t.slug, t.spec_yaml);
      message.success(`已导出 ${t.name} 的 YAML`);
    } catch (e) {
      message.error(errMsg(e, '导出失败'));
    }
  };

  // 卡片头「更多」菜单（原表操作列同款语义，P2 卡片化后原样迁移）：主操作（运行/记录）
  // 常驻卡底，二级操作（复制/导出/嵌入/版本/编辑/删除）收进菜单——删除仍走二次确认。
  const chainMenu = (t: ChainTemplateView): MenuProps => ({
    items: [
      { key: 'clone', icon: <CopyOutlined />, label: '复制工作流' },
      { key: 'export', icon: <DownloadOutlined />, label: '导出 YAML' },
      { type: 'divider' },
      {
        key: 'embed',
        icon: <CodeOutlined />,
        label: (
          <Tooltip
            title={
              chainEmbeddable(t.team_id)
                ? '把这条工作流以可嵌入小气泡交给外部程序'
                : '团队私有链不对外暴露（外部接入面只看得到平台全局链与包声明链）'
            }
          >
            <span>嵌入</span>
          </Tooltip>
        ),
        disabled: !chainEmbeddable(t.team_id),
      },
      ...(isPackChain(t)
        ? []
        : [
            { key: 'versions', icon: <HistoryOutlined />, label: '版本' },
            { key: 'edit', icon: <EditOutlined />, label: '编辑' },
            { key: 'delete', icon: <DeleteOutlined />, label: '删除', danger: true },
          ]),
    ],
    onClick: ({ key, domEvent }) => {
      if (key === 'clone') {
        setCloneFor(t);
        return;
      }
      if (key === 'export') {
        exportChain(t);
        return;
      }
      if (key === 'embed') {
        setEmbedFor(t);
        return;
      }
      if (key === 'versions') {
        setVersionFor(t);
        return;
      }
      if (key === 'edit') {
        openEdit(t);
        return;
      }
      if (key === 'delete') {
        domEvent.stopPropagation();
        confirmDeleteFor(t);
      }
    },
  });

  return (
    <div style={{ padding: 16, overflowY: 'auto', flex: 1 }}>
      <Space orientation="vertical" size={12} style={{ width: '100%' }}>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={fetchList}>
            刷新
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            新建工作流
          </Button>
          {isAdmin && (
            <Button icon={<ExperimentOutlined />} onClick={() => navigate('evals')}>
              评测回归
            </Button>
          )}
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            自定义工作流：可派发不可路由；触发 = 手动运行 / 定时触发器 / 告警路由
          </Typography.Text>
        </Space>
        <AlertRoutesOverview routes={alertRoutes} />
        {/* 存量体检告警（批次四百六十八）：admin 可见；非 admin 不拉不显（运维级信息）。 */}
        {isAdmin && staleImpacts.length > 0 && (
          <Alert
            type="warning"
            showIcon
            title={`${staleImpacts.length} 条已启用的工作流引用了未注册的专家（当前跑不了）`}
            description={
              <Space orientation="vertical" size={2}>
                {staleImpacts.map((im) => (
                  <Typography.Text key={im.slug} style={{ fontSize: 12 }}>
                    {im.name || im.slug}（{im.slug}）：缺 {im.missing_experts?.join('、')}
                    ——通常是所属包被停用；请启用该包，或停用/改写这条工作流。
                  </Typography.Text>
                ))}
              </Space>
            }
          />
        )}
        <BuiltinFlowsStrip automations={schedules} onOpenSchedules={() => switchWorkflowTab('schedules')} />
        {/* 统计行 + 筛选 + 卡片网格（P2，LF sops 资产列表图对位）：表格退役换两列卡。
            原列宽契约（批次四百六十九）随表消失，防缺陷精神迁入卡片契约测试：
            删除仍收「更多」菜单、描述两行截断、指标不挤压、窄屏单列。 */}
        <div className="chain-stat-grid">
          <div className="chain-stat">
            <div className="chain-stat-value">{stats.total}</div>
            <div className="chain-stat-label">工作流总数</div>
          </div>
          <div className="chain-stat">
            <div className="chain-stat-value">{stats.enabled}</div>
            <div className="chain-stat-label">已启用</div>
          </div>
          <div className="chain-stat">
            <div className="chain-stat-value">{stats.schedules}</div>
            <div className="chain-stat-label">定时触发</div>
          </div>
          <div className="chain-stat">
            <div className="chain-stat-value">{stats.routes}</div>
            <div className="chain-stat-label">告警路由</div>
          </div>
          <div className="chain-stat">
            <div className="chain-stat-value">{stats.nodes}</div>
            <div className="chain-stat-label">节点总数</div>
          </div>
        </div>
        <div className="chain-card-filter">
          <Input.Search
            allowClear
            placeholder="搜索名称 / slug / 描述"
            style={{ maxWidth: 260 }}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <Segmented
            value={stateFilter}
            onChange={(v) => setStateFilter(v as 'all' | 'on' | 'off')}
            options={[
              { label: '全部', value: 'all' },
              { label: '启用', value: 'on' },
              { label: '停用', value: 'off' },
            ]}
          />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {filtered.length}/{rows.length} 条
          </Typography.Text>
        </div>
        <Spin spinning={loading}>
          {filtered.length === 0 ? (
            <div className="bq-table-empty">
              <BianqueEmpty size="compact" />
            </div>
          ) : (
            <div className="chain-card-grid">
              {filtered.map((t) => {
                const { schedules: sch, alertRoutes: rt } = collectWorkflowTriggers(t.slug, schedules, alertRoutes);
                const activeSchedules = sch.filter((a) => a.enabled).length;
                const activeRoutes = rt.filter((r) => r.status === 'enabled' || r.status === 'pack').length;
                const legacy = legacyIds.has(t.id);
                return (
                  <div className="chain-card" key={t.id}>
                    <div className="chain-card-head">
                      {isPackChain(t) ? (
                        <Tag color="blue" style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: '16px' }}>
                          包链
                        </Tag>
                      ) : (
                        <Switch
                          size="small"
                          checked={t.enabled}
                          disabled={legacy}
                          onChange={(v) => void toggle(t, v)}
                          aria-label={`${t.name} 启停`}
                        />
                      )}
                      <Typography.Text strong ellipsis={{ tooltip: t.name }} style={{ flex: 1, minWidth: 0 }}>
                        {t.name}
                      </Typography.Text>
                      {legacy && (
                        <Tooltip title="v2 旧模型已退役（数据作废）：打开编辑器可只读留档；请按 v3 重建">
                          <Tag color="orange" style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: '16px' }}>
                            v2·已退役
                          </Tag>
                        </Tooltip>
                      )}
                      <Dropdown trigger={['click']} menu={chainMenu(t)}>
                        <Button size="small" type="text" icon={<MoreOutlined />} aria-label="更多操作" />
                      </Dropdown>
                    </div>
                    <div className="chain-card-meta">
                      <Typography.Text code style={{ fontSize: 12 }} ellipsis={{ tooltip: t.slug }}>
                        {t.slug}
                      </Typography.Text>
                      {t.created_by?.startsWith('pack:') ? (
                        <Tag color="geekblue" style={{ marginInlineEnd: 0 }}>
                          {t.created_by.slice(5)}
                        </Tag>
                      ) : (
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {t.created_by}
                        </Typography.Text>
                      )}
                    </div>
                    {t.description && (
                      <Tooltip title={t.description}>
                        <Typography.Text type="secondary" className="chain-card-desc">
                          {t.description}
                        </Typography.Text>
                      </Tooltip>
                    )}
                    <div className="chain-card-metrics">
                      <Tag style={{ marginInlineEnd: 0 }}>节点 {t.node_count ?? 0}</Tag>
                      <Button
                        size="small"
                        type="text"
                        style={{ padding: '0 4px', height: 22 }}
                        onClick={() => setTriggersFor(t)}
                        aria-label={`${t.name} 触发器`}
                      >
                        <Space size={4}>
                          <Tooltip title={`定时触发 ${activeSchedules}/${sch.length} 启用`}>
                            <Tag
                              icon={<ClockCircleOutlined />}
                              color={activeSchedules > 0 ? 'blue' : 'default'}
                              style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: '16px' }}
                            >
                              {sch.length}
                            </Tag>
                          </Tooltip>
                          <Tooltip title={`告警路由 ${activeRoutes}/${rt.length} 启用`}>
                            <Tag
                              icon={<ThunderboltOutlined />}
                              color={activeRoutes > 0 ? 'geekblue' : 'default'}
                              style={{ marginInlineEnd: 0, fontSize: 11, lineHeight: '16px' }}
                            >
                              {rt.length}
                            </Tag>
                          </Tooltip>
                          <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                            触发
                          </Typography.Text>
                        </Space>
                      </Button>
                    </div>
                    <div className="chain-card-actions">
                      <Button
                        size="small"
                        type="primary"
                        ghost
                        icon={<CaretRightOutlined />}
                        disabled={!t.enabled || legacy}
                        onClick={() => setRunFor(t)}
                      >
                        运行
                      </Button>
                      <Button size="small" icon={<HistoryOutlined />} onClick={() => openRuns(t)}>
                        记录
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Spin>
      </Space>

      <ChainCreateWizard
        open={wizardOpen}
        onCancel={() => setWizardOpen(false)}
        onCreate={createFromWizard}
      />

      <ChainDagEditor
        open={formOpen}
        creating={!editing}
        chain={editing}
        initialSpec={initialSpec}
        autoFocusNl={autoFocusNl}
        fullPage={fullPage}
        onToggleFullPage={editing ? toggleFullPage : undefined}
        chainOptions={chainOptions}
        onClose={closeEditor}
        onSaved={fetchList}
      />

      {triggersFor && (
        <ChainTriggersDrawer
          chain={triggersFor}
          triggers={collectWorkflowTriggers(triggersFor.slug, schedules, alertRoutes)}
          open
          onClose={() => setTriggersFor(null)}
          onChanged={refetchTriggers}
        />
      )}

      <ChainEmbedModal chain={embedFor} onClose={() => setEmbedFor(null)} />

      <Drawer
        title={`运行记录：${runsFor?.slug ?? ''}`}
        size={640}
        open={!!runsFor}
        destroyOnHidden
        onClose={() => setRunsFor(null)}
      >
        <Table<ChainRunView>
          rowKey="session_id"
          size="small"
          loading={runsLoading}
          locale={{ emptyText: '这条工作流还没有触发记录' }}
          dataSource={runs}
          pagination={false}
          columns={[
            {
              title: '状态',
              width: 90,
              render: (_, r) => <SessionStatusTag status={r.status} />,
            },
            {
              title: '会话',
              render: (_, r) => (
                <Space orientation="vertical" size={0}>
                  <Typography.Text style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 300 }}>
                    {r.title || r.case_id}
                  </Typography.Text>
                  <Typography.Text type="secondary" className="mono" style={{ fontSize: 11 }}>
                    {r.host || '本机'} · {fmtDateTime(r.updated_at)}
                  </Typography.Text>
                </Space>
              ),
            },
            {
              title: '用量',
              width: 130,
              render: (_, r) =>
                r.llm_calls > 0 ? (
                  <Tooltip title={`${r.llm_calls} 次 LLM 调用`}>
                    <Typography.Text className="mono" type="secondary" style={{ fontSize: 11 }}>
                      {formatTokens(r.prompt_tokens + r.completion_tokens)} tok
                      {costLabel(r.cost_usd, r.cost_status) && ` · ${costLabel(r.cost_usd, r.cost_status)}`}
                    </Typography.Text>
                  </Tooltip>
                ) : null,
            },
            {
              title: '',
              width: 182,
              render: (_, r) => (
                <Space size={4}>
                  <Button size="small" type="link" style={{ padding: 0 }} onClick={() => setDetailRun(r)}>
                    详情
                  </Button>
                  <Button
                    size="small"
                    type="link"
                    style={{ padding: 0 }}
                    icon={<ApartmentOutlined />}
                    onClick={() => {
                      selectSession(r.session_id);
                      setTopoFor({ slug: runsFor?.slug ?? '', sessionId: r.session_id });
                    }}
                  >
                    拓扑
                  </Button>
                  <Button
                    size="small"
                    type="link"
                    style={{ padding: 0 }}
                    onClick={() => {
                      setRunsFor(null);
                      openSession(r.session_id);
                    }}
                  >
                    打开
                  </Button>
                  {RERUNNABLE.has(r.status) && runsFor && (
                    <Tooltip title="以同链新建会话重跑（原会话保留可追溯）">
                      <Button
                        size="small"
                        type="link"
                        style={{ padding: 0 }}
                        icon={<RedoOutlined />}
                        onClick={() => {
                          setRunHost(r.host ?? '');
                          setRunInput('');
                          setRunFor(runsFor);
                        }}
                      >
                        重跑
                      </Button>
                    </Tooltip>
                  )}
                </Space>
              ),
            },
          ]}
        />
      </Drawer>

      <ChainTopologyDrawer
        open={!!topoFor}
        slug={topoFor?.slug ?? ''}
        sessionId={topoFor?.sessionId ?? ''}
        onClose={() => setTopoFor(null)}
      />

      <Drawer
        title={`运行工作流：${runFor?.slug ?? ''}`}
        size={480}
        open={!!runFor}
        destroyOnHidden
        onClose={() => setRunFor(null)}
      >
        <Space orientation="vertical" style={{ width: '100%' }} size={12}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            以 entry=chain 创建会话（与报障同一治理链：P0 红线/审计门/审批闸门全程生效）。
          </Typography.Text>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>目标主机</Typography.Text>
            <AutoComplete
              value={runHost}
              onChange={setRunHost}
              options={hostAutoOptions}
              filterOption
              placeholder="主机名 / IP / ~/.ssh/config 别名；空=本机"
              style={{ marginTop: 4 }}
            />
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              含 execute/approval 处置节点的工作流必须指定目标主机（防命令静默落在服务本机）。
            </Typography.Text>
          </div>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>触发输入</Typography.Text>
            <Input.TextArea
              rows={5}
              value={runInput}
              onChange={(e) => setRunInput(e.target.value)}
              placeholder="触发输入，如：检查 /data 分盘 IO 异常"
              style={{ marginTop: 4 }}
            />
          </div>
          <Button type="primary" block onClick={() => void run()}>
            触发
          </Button>
        </Space>
      </Drawer>
      <ChainVersionsDrawer chainID={versionFor?.id ?? ''} open={!!versionFor} onClose={() => setVersionFor(null)} />
      <CloneChainModal
        open={!!cloneFor}
        source={cloneFor}
        existingSlugs={existingSlugs}
        onCancel={() => setCloneFor(null)}
        onCreated={() => fetchList()}
      />
      <RunDetailDrawer open={!!detailRun} run={detailRun} onClose={() => setDetailRun(null)} />
    </div>
  );
}
