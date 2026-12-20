// 工作流画布编辑器（spec 2026-09-18-chain-v2-workflow §9 画布补课）：DAG 拓扑 +
// 节点属性面板 + 结构编辑（增删/移位/分支管理）+ YAML 直编双 Tab 双向同步。
// 自然语言一句话生成草稿内嵌新建态（批次一百八十由独立入口收敛进来，对齐定时任务
// 「用一句话创建」形态）：LLM 产 YAML→服务端 ValidateSpec→画布预填，人工审阅才保存。
// 序列化口径 spec_yaml 直取直存不变（后端保存期全量校验是唯一法律，画布校验只是预检）。
// 语义提醒：链可派发不可路由——分支/并行只改变执行形状，治理闸门全程串行。
//
// 批611 拆分：纯算子与无 JSX 的 hooks 收进 editor/ 分件——
//   validate.ts   = 校验派生（problems/nodeCount/nodeBudget）+ 问题定位 + 选中态自愈
//   scheduleConn.ts = 连线端口候选/重连目标（纯）+ 连线三态 hook
//   nlDraft.ts    = NL 草稿 touched 判据（纯）+ 生成/预填 hook
//   graphEdit.ts  = v3 图结构编辑 handler 簇
//   treeEdit.ts   = v2 树结构编辑 handler 簇
// 本文件 = Drawer 容器：装载 effect / 撤销栈 / 快捷键 / YAML 双向 / 保存编排 / JSX 渲染。
import { App as AntApp, Alert, Badge, Button, Drawer, Dropdown, Input, Popconfirm, Segmented, Select, Space, Tag, Tooltip, Typography } from 'antd';
import {
  ApartmentOutlined,
  BorderOutlined,
  CodeOutlined,
  CompressOutlined,
  CopyOutlined,
  DeleteOutlined,
  DeploymentUnitOutlined,
  ExpandOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MinusOutlined,
  PlusOutlined,
  RedoOutlined,
  SafetyOutlined,
  SearchOutlined,
  StopOutlined,
  ThunderboltOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as chainsApi from '../../api/chains';
import { listMcp } from '../../api/inventory';
import { errMsg } from '../../api/client';
import type { ChainTemplateView, ChainValidateView, ChainVersionsView, McpServerView } from '../../types/api';
import { ChainVersionsDrawer } from './ChainVersionsDrawer';
import {
  GRAPH_PORT_FAIL,
  GRAPH_PORT_OUT,
  chainTypeMeta,
  createHistory,
  dumpChainSpec,
  graphNodeType,
  historyCanRedo,
  historyCanUndo,
  parseChainSpec,
  pushHistory,
  redoHistory,
  templateGraphSpec,
  undoHistory,
} from '../../utils/chainGraph';
import type { ChainNodeType, ChainSpecVM, GraphEdgeVM, GraphNodeVM, HistoryState } from '../../utils/chainGraph';
import { ChainCanvas } from './ChainCanvas';
import type { ChainCanvasHandle } from './ChainCanvas';
import { useExpertOptions } from '../../hooks/useExpertNames';
import { useHotkeys } from '../../hooks/useHotkeys';
import { useAuthStore } from '../../store/authStore';
import { toTeamOptions, useTeamInfos } from '../../hooks/useTeamInfos';
import { CUSTOM_SLUG_RE, GRAPH_TYPE_OPTIONS } from './editor/constants';
import { GraphNodePropPanel, TYPE_ICONS } from './editor/PropPanels';
import { deriveSpecValidation, issueLocate, parseEdgeSelection, useSelectionHeal } from './editor/validate';
import { ChainCheckPanel } from './editor/CheckPanel';
import { EdgeConditionPanel } from './editor/EdgeConditionPanel';
import { connectPortOptionsOf, reconnectTargetOptionsOf, useGraphConnect } from './editor/scheduleConn';
import { useNlDraft } from './editor/nlDraft';
import { slugHintOf } from './editor/helpers';
import { fmtDateTime } from '../../utils/datetime';
import { chainDraftKey, clearChainDraft, loadChainDraft, saveChainDraft } from './editor/chainDraft';
import { useDirtyBeforeUnload } from '../../hooks/useDirtyBeforeUnload';
import { useGraphEditing } from './editor/graphEdit';
import { VarKeysProvider } from '../../utils/chainGraph/varKeysContext';
import { lsGetString, lsSetString } from '../../utils/localStorage';

// 节点库/小地图偏好持久化键（localStorage bq 命名空间；缺省全开）。
const PALETTE_OPEN_KEY = 'bq-dag-palette-open';
const MINIMAP_ON_KEY = 'bq-dag-minimap';
const PALETTE_GROUPS_KEY = 'bq-dag-palette-groups';
// 节点库分组（LoopForge palette 分组语义；与 GRAPH_TYPE_OPTIONS 同源按类型归类）。
const PALETTE_NODE_GROUPS: { key: string; label: string; types: ChainNodeType[] }[] = [
  { key: 'analysis', label: '分析与工具', types: ['agent', 'tool', 'chain'] },
  { key: 'flow', label: '流程控制', types: ['condition', 'parallel'] },
  { key: 'governance', label: '审批与处置', types: ['approval', 'execute'] },
  { key: 'notify', label: '通知', types: ['notify'] },
];

// ── 主编辑器 ──

export interface ChainDagEditorProps {
  open: boolean;
  creating: boolean;
  chain: ChainTemplateView | null; // editing 时非空
  initialSpec?: ChainSpecVM | null; // creating 时的预填草稿（专家页「生成操作流程链」P3；null=出厂模板）
  /** 创建向导选了「AI 一句话生成」：进画布后聚焦自然语言输入条（不自动发送）。 */
  autoFocusNl?: boolean;
  /** 全页编辑（深链 #/workflows/<id> 打开；LoopForge #/flow/<id> 对位）。 */
  fullPage?: boolean;
  onToggleFullPage?: () => void;
  /** 子链节点候选（当前可见工作流 slug/name）。 */
  chainOptions?: { value: string; label: string }[];
  onClose: () => void;
  onSaved: () => void;
}

export function ChainDagEditor({ open, creating, chain, initialSpec, autoFocusNl = false, fullPage = false, onToggleFullPage, chainOptions, onClose, onSaved }: ChainDagEditorProps) {
  const { message, modal } = AntApp.useApp();
  const [mode, setMode] = useState<'canvas' | 'yaml'>('canvas');
  // 画布 / 配置检查（LoopForge「canvas / check」双视图对位）：检查视图只读，
  // 复用右侧校验清单的定位能力，给多问题场景一个可扫描的全宽面板。
  const [canvasView, setCanvasView] = useState<'canvas' | 'check'>('canvas');
  const [viewportW, setViewportW] = useState(() => (typeof window === 'undefined' ? 1280 : window.innerWidth));
  useEffect(() => {
    if (!open) return;
    const onResize = (): void => setViewportW(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open]);
  const [slug, setSlug] = useState('');
  // slug 是否被用户/NL 显式定过（批617：新建态名称→slug 自动派生只覆盖未定过的 slug）。
  const slugTouchedRef = useRef(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const nlStripRef = useRef<HTMLDivElement | null>(null);
  // 团队作用域（批次一百一十六，链=资产）：creating 时可选挂本队（空=全局仅 admin）。
  // 团队候选按角色分源走 useTeamInfos 单源 hook（新建态才拉）。
  const isAdmin = useAuthStore((s) => s.role) === 'admin';
  const [teamId, setTeamId] = useState<string | undefined>(undefined);
  const teamOptions = toTeamOptions(useTeamInfos(open && creating));
  // 文档状态 = 撤销栈的 current（快照式历史：past/future 存「编辑前」的整份 spec）。
  // 编辑一律经 applySpec 提交（自动入栈 ⇒ 可撤销）；保存/运行不改 spec ⇒ 不入栈。
  // ⭐ 初始历史用 **v3 图模板**（批次四百二十一，与新建路径一致 ⇒ 打开编辑器就是
  // 可保存的 v3 图，而不是「v2 骨架 + 保存必 400」的死路）。
  const [history, setHistory] = useState<HistoryState>(() => createHistory(templateGraphSpec('', '', '')));
  const spec = history.current;
  const [yamlText, setYamlText] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  // 旧 v2 链（已退役，批621）：装载时识别 → 只读提示，不进入编辑（数据作废，重建 v3）。
  const [legacyV2, setLegacyV2] = useState<string | null>(null);
  const legacyRef = useRef(false);
  // 图模型编辑态（v3）：选中边 / 框选多选（Shift+拖拽命中的节点 id 集合，批量删除用）。
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [multiSelected, setMultiSelected] = useState<string[]>([]);
  const { experts, bySlug: expertNames } = useExpertOptions();
  const [mcps, setMcps] = useState<McpServerView[]>([]);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [validating, setValidating] = useState(false);
  const [serverCheck, setServerCheck] = useState<ChainValidateView | null>(null);
  const canvasRef = useRef<ChainCanvasHandle | null>(null);
  const [zoomPct, setZoomPct] = useState(1);
  // 节点库（LoopForge palette 对位）：搜索 + 折叠 + 拖到画布落位（手工 position）。
  // 折叠态/分组折叠态落 localStorage（下次打开沿用）；分组同源归类 + 可折叠。
  const [paletteQ, setPaletteQ] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(() => lsGetString(PALETTE_OPEN_KEY) !== '0');
  const [minimapOn, setMinimapOn] = useState(() => lsGetString(MINIMAP_ON_KEY) !== '0');
  const [paletteGroupsCollapsed, setPaletteGroupsCollapsed] = useState<Record<string, boolean>>(() => {
    const raw = lsGetString(PALETTE_GROUPS_KEY);
    if (!raw) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).map(([k, v]) => [k, v === true]));
      }
    } catch {
      /* 损坏值忽略，回落全展开 */
    }
    return {};
  });
  // 节点右键菜单（LoopForge 节点上下文菜单对位）：id + 屏幕坐标（fixed 定位）。
  const [ctxMenu, setCtxMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const togglePaletteOpen = (): void =>
    setPaletteOpen((v) => {
      const next = !v;
      lsSetString(PALETTE_OPEN_KEY, next ? '1' : '0');
      return next;
    });
  const toggleMinimap = (): void =>
    setMinimapOn((v) => {
      const next = !v;
      lsSetString(MINIMAP_ON_KEY, next ? '1' : '0');
      return next;
    });
  const togglePaletteGroup = (key: string): void =>
    setPaletteGroupsCollapsed((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      lsSetString(PALETTE_GROUPS_KEY, JSON.stringify(next));
      return next;
    });
  const paletteOptions = useMemo(() => {
    const q = paletteQ.trim().toLowerCase();
    return GRAPH_TYPE_OPTIONS.filter((o) => !q || o.label.toLowerCase().includes(q));
  }, [paletteQ]);
  const paletteGroups = useMemo(
    () =>
      PALETTE_NODE_GROUPS.map((g) => ({
        ...g,
        options: g.types.flatMap((t) => paletteOptions.filter((o) => o.value === t)),
      })).filter((g) => g.options.length > 0),
    [paletteOptions],
  );
  // 专家卡（LoopForge 角色库对位）：拖入/点击直接创建已绑定该专家的 agent 节点。
  const expertPaletteOptions = useMemo(() => {
    const q = paletteQ.trim().toLowerCase();
    return (experts ?? [])
      .filter((e) => !e.slug.startsWith('workflow/') && e.slug !== 'ops-scheduler')
      .filter((e) => !q || `${e.name} ${e.slug}`.toLowerCase().includes(q))
      .slice(0, 24);
  }, [experts, paletteQ]);

  // 右键菜单外点/Esc 关闭（window 级监听；菜单内部点击不关，由 action 自己关）。
  useEffect(() => {
    if (!ctxMenu) return;
    const onDown = (e: MouseEvent): void => {
      const el = e.target as HTMLElement | null;
      if (el?.closest?.('.dag-ctx-menu')) return;
      setCtxMenu(null);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setCtxMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [ctxMenu]);

  // ── 结构编辑提交面（clone → mutate → set）──
  //
  // applySpec 把新状态压进历史栈（⇒ 可撤销）。coalesceKey 相同且在时间窗内的连续编辑
  // 合成一次撤销（属性面板逐字输入不会把撤销栈打成逐字符）；结构性编辑不带 key ⇒
  // 永远独立成步。v2 树/v3 图两套 handler 簇分别收在 editor/treeEdit.ts / graphEdit.ts。
  const applySpec = (next: ChainSpecVM | ((prev: ChainSpecVM) => ChainSpecVM), opts?: { coalesceKey?: string }): void => {
    setHistory((h) => {
      const nxt = typeof next === 'function' ? next(h.current) : next;
      return pushHistory(h, nxt, opts);
    });
  };

  const selectedEdgeIdx = parseEdgeSelection(selectedEdge);
  const graphEdit = useGraphEditing({
    spec,
    applySpec,
    selected,
    selectedEdgeIdx,
    multiSelected,
    setSelected,
    setSelectedEdge,
    setMultiSelected,
  });
  const conn = useGraphConnect({ nodes: spec.nodes ?? [], mutateGraph: graphEdit.mutateGraph });
  // 连线态 ref 镜像（Esc 快捷键只注册一次，回调读现状——批617：Esc 先取消连线再清选中）。
  const connectRef = useRef<{ active: boolean; end: () => void }>({ active: false, end: () => {} });
  connectRef.current = { active: conn.connectMode, end: conn.endConnect };

  // 节点库卡片渲染（分组内与折叠图标条同源）：点击/拖拽语义与原 palette 一致。
  const renderPaletteNodeCard = (o: (typeof paletteOptions)[number]) => {
    const [label, desc] = o.label.split('·');
    return (
      <button
        key={o.value}
        type="button"
        className="dag-palette-card"
        draggable
        aria-label={`添加${o.label}`}
        title={paletteOpen ? undefined : `添加${o.label}`}
        onClick={() => graphEdit.addGraphNodeOfType(o.value)}
        onDragStart={(e) => {
          e.dataTransfer.setData('application/x-bianque-chain-node', o.value);
          e.dataTransfer.effectAllowed = 'copy';
        }}
      >
        <span className="dag-palette-card-icon">{TYPE_ICONS[o.value as ChainNodeType]}</span>
        {paletteOpen && (
          <span className="dag-palette-card-text">
            <b>{label}</b>
            <small>{desc ?? ''}</small>
          </span>
        )}
      </button>
    );
  };
  const renderPaletteExpertCard = (e: (typeof expertPaletteOptions)[number]) => (
    <button
      key={e.slug}
      type="button"
      className="dag-palette-card"
      draggable
      aria-label={`添加专家 ${e.name}`}
      title={paletteOpen ? undefined : `添加专家 ${e.name}`}
      onClick={() => graphEdit.addGraphNodeOfType('agent', undefined, e.slug)}
      onDragStart={(ev) => {
        ev.dataTransfer.setData('application/x-bianque-chain-node', `expert:${e.slug}`);
        ev.dataTransfer.effectAllowed = 'copy';
      }}
    >
      <span className="dag-palette-card-icon dag-palette-card-icon--expert">
        {(e.name || e.slug).trim().slice(0, 1).toUpperCase()}
      </span>
      {paletteOpen && (
        <span className="dag-palette-card-text">
          <b>{e.name || e.slug}</b>
          <small>{e.slug}</small>
        </span>
      )}
    </button>
  );

  // 自然语言生成草稿（仅新建态显形）：一句话→LLM 产 YAML→服务端 ValidateSpec→
  // 画布预填人工审阅。issues 内联回显（改话术原地重试），生成覆盖前有确认防手搭内容被冲。
  const nl = useNlDraft({
    spec,
    name,
    slug,
    baseYaml: creating ? undefined : mode === 'yaml' ? yamlText : dumpChainSpec(spec),
    applySpec,
    onFill: (parsed) => {
      if (creating) {
        // NL 给出的 slug 视为「已定」：后续改名称不再自动派生覆盖它（批617）。
        slugTouchedRef.current = true;
        setSlug(parsed.slug || 'workflow/custom/');
        setName(parsed.name ?? '');
        setDescription(parsed.description ?? '');
      }
      setYamlText('');
      setSelected(null);
      setSelectedEdge(null);
      setMultiSelected([]);
      setMode('canvas');
    },
  });

  // 草稿键与状态（批620）：编辑按链 id、新建固定 new。声明必须早于装载/自动保存/恢复
  // 三个 effect（load effect 会重置恢复检查标记）。
  const draftKey = chainDraftKey(chain?.id ?? null);
  const draftReadyRef = useRef(false);
  const draftRestoreCheckedRef = useRef<string | null>(null);

  // 打开时装载初始内容；YAML 脏数据兜底：解析失败留在 YAML 面修复。
  // creating 时优先消费 initialSpec 草稿（专家页生成链 P3——slug/名称/步骤全预填，
  // 技能钉扎节点直接可校验保存）；无草稿回出厂模板。
  useEffect(() => {
    if (!open) return;
    setSelected(null);
    setSelectedEdge(null);
    setMultiSelected([]);
    setMode('canvas');
    setCanvasView('canvas');
    slugTouchedRef.current = false;
    setLegacyV2(null);
    legacyRef.current = false;
    nl.resetNl();
    if (creating) {
      if (initialSpec) {
        setSlug(initialSpec.slug || 'workflow/custom/');
        setName(initialSpec.name ?? '');
        setDescription(initialSpec.description ?? '');
        setHistory(createHistory(initialSpec));
        setYamlText('');
        // 脏守卫基线（批616）：统一 dump 归一化口径，避免格式差异假报脏
        closeGuardRef.current = {
          slug: initialSpec.slug || 'workflow/custom/',
          name: initialSpec.name ?? '',
          description: initialSpec.description ?? '',
          yaml: dumpChainSpec(initialSpec),
        };
      } else {
        setSlug('workflow/custom/');
        setName('');
        setDescription('');
        // ⭐ 新建链出厂模板给 **v3 图模型**（批次四百二十一）：此前给 v2 树模型，
        // 而 v2 执行面已在批次四百一十八退役 ⇒ 服务端 ValidateSpec 对 v2 **阻断**
        // （文案无 ⚠ 前缀 ⇒ blockingProbs 判为阻断）⇒ 前端清单却显示「✓ 无问题」
        // （前端校验无退役闸门）、保存按钮可点 ⇒ **点保存必 400**：新建工作流的
        // 主路径是个死路。
        // templateGraphSpec 早已实现（4 节点 4 边、单入口、每个 case 有出边 ⇒ 满足
        // 批次四百二十新增的死边规则）却全仓无调用点 —— 现在接上。
        const s = templateGraphSpec('', '我的工作流', '示例：内存分析 → 低置信转人工闸门');
        setHistory(createHistory(s));
        setYamlText('');
        closeGuardRef.current = {
          slug: 'workflow/custom/',
          name: '我的工作流',
          description: '示例：内存分析 → 低置信转人工闸门',
          yaml: dumpChainSpec(s),
        };
      }
    } else if (chain) {
      setSlug(chain.slug);
      setName(chain.name);
      setDescription(chain.description);
      setYamlText(chain.spec_yaml);
      try {
        const parsed = parseChainSpec(chain.spec_yaml);
        setHistory(createHistory(parsed));
        // 脏守卫基线（批616）：initial yaml 取 parse→dump 归一化后的形态——存量链
        // spec_yaml 若与 dump 格式不一致，打开即关不应假报脏。
        closeGuardRef.current = {
          slug: chain.slug,
          name: chain.name,
          description: chain.description,
          yaml: dumpChainSpec(parsed),
        };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        closeGuardRef.current = { slug: chain.slug, name: chain.name, description: chain.description, yaml: chain.spec_yaml };
        if (msg.includes('v2 旧模型')) {
          // v2 旧链已退役（批621，用户令「数据全部作废」）：只读提示，不进入编辑、不覆盖原定义。
          setLegacyV2(msg);
          legacyRef.current = true;
          setYamlText(chain.spec_yaml);
          setHistory(createHistory(templateGraphSpec('', '', '')));
          return;
        }
        setHistory(createHistory(templateGraphSpec(chain.slug, chain.name, chain.description)));
        setMode('yaml');
        message.warning('存量 spec_yaml 解析失败，请在 YAML 面修复后保存');
      }
    }
    // 画布视图由 ChainCanvas 的 fitKey 机制复位（打开/切换链自动适应）
    // MCP 工具面（tool 节点选择器）；专家名册经 useExpertOptions 单源懒拉
    void listMcp()
      .then((r) => setMcps(r.servers ?? []))
      .catch(() => {});
    // 重新打开时允许恢复检查重跑（批620）
    draftRestoreCheckedRef.current = null;
  }, [open, creating, chain, initialSpec, message]);

  // 创建向导选「AI 一句话生成」：进画布后把焦点送到自然语言输入条（只聚焦，不发送）。
  // 依赖 open/creating：向导与画布是同一批状态提交，首帧后 DOM 才挂载。
  useEffect(() => {
    if (!open || !creating || !autoFocusNl) return;
    const t = setTimeout(() => {
      nlStripRef.current?.querySelector('input')?.focus();
    }, 120);
    return () => clearTimeout(t);
  }, [open, creating, autoFocusNl]);

  // ── 草稿自动保存与恢复（批620）──
  // 自动保存：仅在偏离装载基线时写（回基线即清）；恢复检查完成前不写，防覆盖待恢复草稿。
  useEffect(() => {
    if (!open || !draftReadyRef.current) return;
    const t = setTimeout(() => {
      if (!editorDirty()) {
        clearChainDraft(draftKey);
        return;
      }
      const yamlNow = mode === 'yaml' ? yamlText : dumpChainSpec(spec);
      saveChainDraft(draftKey, { v: 1, savedAt: Date.now(), slug, name, description, teamId, yaml: yamlNow });
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, draftKey, slug, name, description, teamId, mode, spec, yamlText]);

  // 恢复：打开编辑器时发现与该链基线不同的草稿 → 提示一键恢复（丢弃则清）。
  useEffect(() => {
    if (!open) return;
    if (legacyRef.current) return; // v2 旧链只读态不恢复草稿（批621）
    if (draftRestoreCheckedRef.current === draftKey) return;
    draftRestoreCheckedRef.current = draftKey;
    draftReadyRef.current = true;
    // 显式预填（创建向导选了起始模板 / 专家页生成草稿）优先于上次残留的「新建」草稿：
    // 否则刚选完模板就弹「恢复上次草稿」，恢复会把本次选择覆盖掉。残留草稿清掉，
    // 以本次显式输入为唯一基线。
    if (creating && initialSpec) {
      clearChainDraft(draftKey);
      return;
    }
    const d = loadChainDraft(draftKey);
    const base = closeGuardRef.current;
    if (!d || !base) return;
    const same = d.yaml === base.yaml && d.slug === base.slug && d.name === base.name && d.description === base.description;
    if (same) {
      clearChainDraft(draftKey);
      return;
    }
    modal.confirm({
      title: '恢复上次未保存的画布草稿？',
      content: `离开时自动保存于 ${fmtDateTime(new Date(d.savedAt).toISOString())}。点「丢弃草稿」从已保存版本开始。`,
      okText: '恢复草稿',
      cancelText: '丢弃草稿',
      onOk: () => {
        setSlug(d.slug);
        setName(d.name);
        setDescription(d.description);
        if (d.teamId) setTeamId(d.teamId);
        try {
          setHistory(createHistory(parseChainSpec(d.yaml)));
          setMode('canvas');
          setYamlText('');
        } catch {
          setYamlText(d.yaml);
          setMode('yaml');
          message.warning('草稿 YAML 解析失败，已留在 YAML 面修复');
        }
        message.success('已恢复上次未保存的草稿');
      },
      onCancel: () => clearChainDraft(draftKey),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, draftKey]);

  // 校验派生 + 节点预算（保存前预检，v3 图模型）。
  // YAML 面实时解析：编辑中的 YAML 文本即时参与校验（不再等「应用到画布」后才刷新；
  // 解析失败也作为一条问题呈现，保存被 canSave 拦下）。
  const yamlParse = useMemo(() => {
    if (mode !== 'yaml') return { spec: null as ChainSpecVM | null, error: '' };
    try {
      return { spec: parseChainSpec(yamlText), error: '' };
    } catch (e) {
      return { spec: null as ChainSpecVM | null, error: e instanceof Error ? e.message : String(e) };
    }
  }, [mode, yamlText]);
  const validationSpec = mode === 'yaml' && yamlParse.spec ? yamlParse.spec : spec;
  const baseValidation = useMemo(() => deriveSpecValidation(validationSpec), [validationSpec]);
  const problems =
    mode === 'yaml' && yamlParse.error ? [`YAML 解析失败：${yamlParse.error}`] : baseValidation.problems;
  const { nodeCount, nodeBudget } = baseValidation;
  const selectedGraphNode: GraphNodeVM | null = selected ? ((spec.nodes ?? []).find((n) => n.id === selected) ?? null) : null;
  // 选中边时清掉节点选中（右侧面板节点优先；否则点边仍显示节点属性，边条件面板永远出不来）。
  const selectEdge = (id: string | null): void => {
    setSelectedEdge(id);
    if (id) setSelected(null);
  };
  // 校验问题 → 画布定位（右侧清单与全宽配置检查共用同一落点语义）。
  const locateIssue = (issue: string): void => {
    const loc = issueLocate(issue);
    if (!loc.target) return;
    if (loc.path) setSelected(loc.path);
    else if (loc.edgeIdx !== null) selectEdge(`e${loc.edgeIdx}`);
  };
  const selectedEdgeVM: GraphEdgeVM | null =
    selectedEdgeIdx >= 0 ? (spec.edges ?? [])[selectedEdgeIdx] ?? null : null;
  // 全页 inspector 是否展开（节点/边/连线中）；无选中时画布全宽，选中后 368px 抽屉覆盖右缘。
  const inspectorOpen = !!selectedGraphNode || !!selectedEdgeVM || !!conn.connectFrom;
  const edgeSourceNode: GraphNodeVM | null =
    selectedEdgeVM ? ((spec.nodes ?? []).find((n) => n.id === selectedEdgeVM.from) ?? null) : null;
  // 连线端口候选（源节点可用的出边端口；纯计算在 editor/scheduleConn.ts）。
  const connectPortOptions = useMemo(
    () => connectPortOptionsOf(spec.nodes ?? [], conn.connectFrom),
    [spec.nodes, conn.connectFrom],
  );
  // 边重连的候选终点（排除源节点自身；纯计算在 editor/scheduleConn.ts）。
  const reconnectTargetOptions = useMemo(() => {
    if (selectedEdgeIdx < 0) return [];
    return reconnectTargetOptionsOf(spec.nodes ?? [], spec.edges ?? [], selectedEdgeIdx);
  }, [selectedEdgeIdx, spec.nodes, spec.edges]);

  // Delete 删除选中节点/边 / Esc 取消选中（输入框聚焦时让位给文本编辑）——经统一注册
  // 中心（批次二百九十九）；open/mode 走 ref 镜像：注册一次的 handler 读现状，
  // 不随渲染重建闭包。
  const hotkeyStateRef = useRef({ open, mode });
  hotkeyStateRef.current = { open, mode };
  const removeSelectionRef = useRef<() => void>(() => {});
  const selectedEdgeRef = useRef<string | null>(null);
  selectedEdgeRef.current = selectedEdge;
  const multiSelectedRef = useRef<string[]>([]);
  multiSelectedRef.current = multiSelected;
  const undoRedoRef = useRef<{ undo: () => void; redo: () => void }>({ undo: () => {}, redo: () => {} });
  // 画布操作缝（快捷键经 ref 调后段定义的 handler——ref 镜像不触发重挂，见 undoRedoRef 范式）
  //   save=保存草稿 / zoomIn·zoomOut=缩放 / duplicate=复制选中节点 / focusRename=F2 聚焦 id 输入框
  const canvasOpsRef = useRef({
    save: () => {},
    zoomIn: () => {},
    zoomOut: () => {},
    duplicate: () => {},
    focusRename: () => {},
  });
  useHotkeys(
    {
      id: 'ChainDagEditor',
      keys: ['delete', 'backspace'],
      desc: '删除选中链节点',
      when: () => hotkeyStateRef.current.open && hotkeyStateRef.current.mode === 'canvas',
      handler: (e: KeyboardEvent) => {
        e.preventDefault();
        if (selectedRef.current || selectedEdgeRef.current || multiSelectedRef.current.length > 0)
          removeSelectionRef.current();
      },
    },
    {
      id: 'ChainDagEditor',
      keys: ['escape'],
      desc: '取消连线/清除选中',
      when: () => hotkeyStateRef.current.open && hotkeyStateRef.current.mode === 'canvas',
      handler: () => {
        // 批617：连线中按 Esc 先退出连线（否则用户以为取消了、实际仍处连线模式）。
        if (connectRef.current.active) {
          connectRef.current.end();
          return;
        }
        setSelected(null);
        setSelectedEdge(null);
        setMultiSelected([]);
      },
    },
    {
      id: 'ChainDagEditor',
      // 撤销/重做：⌘Z / Ctrl+Z 撤销，⇧⌘Z 重做。快捷键中心不区分 shift，
      // 所以只注册一条 'mod+z'，由 handler 看 e.shiftKey 分流（注册两条的话
      // 'mod+z' 会先命中并吃掉 shift+z —— 组合键匹配不带修饰位是既定行为）。
      // 输入框聚焦时快捷键整体让位（浏览器原生文本撤销优先）；离开输入框后，
      // 属性面板里逐字输入的内容按「连续编辑合并」一次性撤销。
      keys: ['mod+z'],
      desc: '撤销（⇧⌘Z 重做）',
      when: () => hotkeyStateRef.current.open && hotkeyStateRef.current.mode === 'canvas',
      handler: (e: KeyboardEvent) => {
        if (e.shiftKey) undoRedoRef.current.redo();
        else undoRedoRef.current.undo();
      },
    },
    {
      id: 'ChainDagEditor',
      // 保存：⌘S。输入框聚焦时**不让位**（skipInputs=false）——保存是全局动作，
      // 用户在 slug/指令输入框里敲一半也该能 ⌘S。
      keys: ['mod+s'],
      desc: '保存画布草稿',
      when: () => hotkeyStateRef.current.open && hotkeyStateRef.current.mode === 'canvas',
      skipInputs: false,
      handler: (e: KeyboardEvent) => {
        e.preventDefault();
        canvasOpsRef.current.save();
      },
    },
    {
      id: 'ChainDagEditor',
      // 缩放：⌘+/⌘-（+/= 同键位；+- 两形都注册）。画布 zoomAt 自带 K_MIN/K_MAX 钳制，
      // 这里 0.4~2 与 onMouseWheel 档距一致（1.12 步进 ⇒ setZoomPct 步进 0.1 近似同档）。
      keys: ['mod+=', 'mod+-'],
      desc: '画布放大/缩小',
      when: () => hotkeyStateRef.current.open && hotkeyStateRef.current.mode === 'canvas',
      handler: (e: KeyboardEvent) => {
        e.preventDefault();
        if (e.key === '=') canvasOpsRef.current.zoomIn();
        else canvasOpsRef.current.zoomOut();
      },
    },
    {
      id: 'ChainDagEditor',
      keys: ['mod+d'],
      desc: '复制选中节点',
      when: () => hotkeyStateRef.current.open && hotkeyStateRef.current.mode === 'canvas',
      handler: (e: KeyboardEvent) => {
        e.preventDefault();
        canvasOpsRef.current.duplicate();
      },
    },
    {
      id: 'ChainDagEditor',
      // 重命名：F2 聚焦属性面板 id 输入框（GraphIdField；选中节点才渲染该面板）。
      keys: ['f2'],
      desc: '重命名选中节点',
      when: () => hotkeyStateRef.current.open && hotkeyStateRef.current.mode === 'canvas',
      handler: (e: KeyboardEvent) => {
        e.preventDefault();
        canvasOpsRef.current.focusRename();
      },
    },
  );

  // 画布选中：连线模式下点节点=发起/完成连线，否则=普通选中。
  const onCanvasSelect = (id: string | null): void => {
    if (conn.connectMode && id) {
      if (!conn.connectFrom) {
        conn.beginConnect(id);
        return;
      }
      conn.completeConnect(id);
      return;
    }
    setSelected(id);
    setSelectedEdge(null);
    // 单选与框选互斥：点节点即退出多选（否则 Delete 会连着框选一起删）。
    setMultiSelected([]);
  };

  // 框选（Shift+拖拽）：多选集合；单选态清空。
  const onBoxSelect = (ids: string[]): void => {
    setMultiSelected(ids);
    if (ids.length > 0) {
      setSelected(null);
      setSelectedEdge(null);
    }
  };

  // 键盘操作用 ref 镜像（监听只绑一次，回调永远拿到最新选中态）
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selected;

  // Delete：框选多选优先批量删，其次选中边，再次选中节点（边/节点选中态互斥）。
  const removeSelection = (): void => {
    if (multiSelected.length > 0) {
      graphEdit.removeMultiSelected();
      return;
    }
    if (selectedEdge) {
      graphEdit.removeSelectedEdge();
      return;
    }
    if (selected) graphEdit.removeGraphNodeById(selected);
  };
  removeSelectionRef.current = removeSelection;

  // 撤销/重做：改的是 spec 内容（保存/运行不改 spec ⇒ 不进历史）。
  const undoSpec = (): void => {
    setHistory((h) => (historyCanUndo(h) ? undoHistory(h) : h));
  };
  const redoSpec = (): void => {
    setHistory((h) => (historyCanRedo(h) ? redoHistory(h) : h));
  };
  undoRedoRef.current = { undo: undoSpec, redo: redoSpec };
  canvasOpsRef.current = {
    save: () => { if (canSave) void saveDraft(); },
    // 缩放走 canvasRef.zoom(factor)（与滚轮 1.12 档距一致）；zoomAt 内部按
    // K_MIN/K_MAX(0.35~1.6) 钳制。zoomPct 是 onViewChange 上报的显示值，不能直接 set。
    zoomIn: () => canvasRef.current?.zoom(1.12),
    zoomOut: () => canvasRef.current?.zoom(1 / 1.12),
    duplicate: () => { const id = selectedRef.current; if (id) graphEdit.duplicateGraphNodeById(id); },
    focusRename: () => document.querySelector<HTMLInputElement>('.dag-node-id-input')?.focus(),
  };

  // 选中态自愈：撤销/删节点后，选中的节点/边可能已不存在 ⇒ 清除悬空选中。
  useSelectionHeal({
    spec,
    selected,
    selectedEdge,
    multiSelected,
    setSelected,
    setSelectedEdge,
    setMultiSelected,
  });

  // ── YAML 双向 ──
  // 顶部 slug/名称/描述为权威面，序列化前合并进 spec，避免两处漂移。
  const mergedSpec = (base: ChainSpecVM): ChainSpecVM => ({
    ...base,
    slug: (creating ? slug.trim() : chain?.slug || base.slug) || base.slug,
    name: name.trim() || base.name,
    description: description.trim() || base.description,
  });

  const switchMode = (m: 'canvas' | 'yaml'): void => {
    if (m === mode) return;
    if (m === 'yaml') {
      setYamlText(dumpChainSpec(mergedSpec(spec)));
      setMode('yaml');
      return;
    }
    try {
      const s = parseChainSpec(yamlText);
      // YAML 面回画布 = 一次内容替换（可撤销：退回上一版画布内容）
      applySpec(s);
      if (s.slug) setSlug(s.slug);
      if (s.name) setName(s.name);
      if (s.description) setDescription(s.description);
      setSelected(null);
      setSelectedEdge(null);
      setMultiSelected([]);
      setMode('canvas');
    } catch (e) {
      message.error(errMsg(e, 'YAML 解析失败'));
    }
  };

  const slugInvalid = creating && !CUSTOM_SLUG_RE.test(slug);
  const canSave = !slugInvalid && problems.length === 0;

  // 关闭脏守卫（批616）：与装载快照比对 slug/名称/描述/spec（统一 dump 归一化口径）。
  // YAML 面编辑以 yamlText 为准（未回画布的编辑也算改动）；Esc/取消/遮罩关闭同走此守卫。
  const closeGuardRef = useRef<{ slug: string; name: string; description: string; yaml: string } | null>(null);
  const editorDirty = (): boolean => {
    const base = closeGuardRef.current;
    if (!base) return false;
    const yamlNow = mode === 'yaml' ? yamlText : dumpChainSpec(spec);
    return slug !== base.slug || name !== base.name || description !== base.description || yamlNow !== base.yaml;
  };
  const attemptClose = () => {
    if (legacyV2) {
      onClose();
      return;
    }
    if (!editorDirty()) {
      onClose();
      return;
    }
    modal.confirm({
      title: '放弃未保存的修改？',
      content: '画布/YAML 的修改尚未保存，关闭后将丢失（也会清掉自动保存的草稿）。',
      okText: '放弃修改',
      okButtonProps: { danger: true },
      cancelText: '继续编辑',
      onOk: () => {
        // 主动放弃 = 草稿也不再需要（批620）
        clearChainDraft(draftKey);
        onClose();
      },
    });
  };
  // 刷新/关标签原生确认（批620）；应用内跳转由草稿自动保存+恢复兜底。
  useDirtyBeforeUnload(open && editorDirty());

  // 内容一动，服务端校验结论即过期（spec 保存前预检：客户端清单即时 + 服务端按需）
  useEffect(() => {
    setServerCheck(null);
  }, [spec, yamlText, slug]);

  // 服务端全量校验+结构回显（不落库；专家注册/路由字段/包链冲突只有服务端知道）
  const serverValidate = async (): Promise<void> => {
    const yaml = mode === 'yaml' ? yamlText : dumpChainSpec(spec);
    setValidating(true);
    try {
      setServerCheck(await chainsApi.validateChain(slug.trim() || chain?.slug || '', yaml));
    } catch (e) {
      message.error(errMsg(e, '校验请求失败'));
    } finally {
      setValidating(false);
    }
  };

  // 保存草稿（LoopForge save/publish 分离对位）：
  //   - 新建：createChain（后端缺省停用）+ saveChainDraft 落修订；创建后关闭编辑器。
  //   - 编辑：updateChain 只改元数据（spec_yaml 传**原线上 YAML**，不把新图写进运行面），
  //     新图走 saveChainDraft 落草稿修订；编辑器不关闭，发布后才切换运行版本。
  // 返回 true=草稿已保存（发布流程要继续），false=失败/校验未过。
  const saveDraft = async (): Promise<boolean> => {
    if (legacyV2) {
      message.warning('该工作流是 v2 旧模型（已退役），不能保存——请删除后按 v3 重建');
      return false;
    }
    let final = spec;
    if (mode === 'yaml') {
      try {
        final = parseChainSpec(yamlText);
      } catch (e) {
        message.error(errMsg(e, 'YAML 解析失败'));
        return false;
      }
    }
    if (!canSave) {
      message.warning(problems.length > 0 ? `校验未通过（${problems.length} 项），见右侧问题清单` : 'slug 须匹配 workflow/custom/[a-z0-9-]+');
      return false;
    }
    setSaving(true);
    try {
      const spec_yaml = dumpChainSpec(mergedSpec(final));
      if (creating) {
        if (!isAdmin && !teamId) {
          message.warning('成员建链须挂本队（团队=资产归属，产出会话落团）');
          return false;
        }
        const created = await chainsApi.createChain({ slug: slug.trim(), name: name.trim(), description: description.trim(), spec_yaml, team_id: teamId ?? '' });
        try {
          await chainsApi.saveChainDraft(created.chain.id, spec_yaml, '编辑器创建');
        } catch (e) {
          // 链已创建（live spec 已生效）——版本留档失败只告警，不让用户重试撞 slug。
          message.warning(errMsg(e, '版本历史记录失败（工作流已创建）'));
        }
        clearChainDraft(draftKey);
        message.success('工作流已创建（默认停用；版本历史已留档）');
        onClose();
        onSaved();
        return true;
      }
      if (!chain) return false;
      // 元数据更新走 updateChain，但 spec 传原线上 YAML——不把草稿提前写进运行面。
      // 名称/描述都没改时完全不碰线上模板（避免并发编辑时用旧 spec 覆盖别人的 live 变更）。
      if (name.trim() !== chain.name || description.trim() !== chain.description) {
        await chainsApi.updateChain(chain.id, { name: name.trim(), description: description.trim(), spec_yaml: chain.spec_yaml });
      }
      const rev = await chainsApi.saveChainDraft(chain.id, spec_yaml, '编辑器草稿');
      setDraftRev(typeof rev.rev === 'number' ? rev.rev : null);
      // 基线推进到已保存内容：编辑器保持打开且不再显示脏态。
      setName(name.trim());
      setDescription(description.trim());
      closeGuardRef.current = { slug: slug.trim(), name: name.trim(), description: description.trim(), yaml: spec_yaml };
      clearChainDraft(draftKey);
      const v = await chainsApi.getChainVersions(chain.id);
      setVersions(v);
      message.success('草稿已保存；发布会后才切换运行版本');
      onSaved();
      return true;
    } catch (e) {
      message.error(errMsg(e, '保存失败'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  // 发布最新草稿为运行版本（若当前有未保存修改，先落草稿）。
  const publish = async (): Promise<void> => {
    if (!chain || creating || publishing) return;
    if (editorDirty() && !(await saveDraft())) return;
    setPublishing(true);
    try {
      const v = await chainsApi.publishChain(chain.id);
      setVersions(v);
      setDraftRev(null);
      message.success(`已发布 v${v.published_rev}（运行面已切换）`);
      onSaved();
    } catch (e) {
      message.error(errMsg(e, '发布失败'));
    } finally {
      setPublishing(false);
    }
  };

  // 版本标签（LF designer 顶部「v1·发布态」对位）：编辑既有链时拉一次版本面——
  // vN/未发布/漂移徽标 + 「版本」入口（抽屉内发布/回滚/漂移明细）；新建态无版本面。
  const [versions, setVersions] = useState<ChainVersionsView | null>(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  // 未发布草稿修订号（saveChainDraft 返回；发布后清空）。打开既有链时若服务端
  // 有比线上更新的 draft 修订，加载它作为编辑基线（保存与发布分离的核心）。
  const [draftRev, setDraftRev] = useState<number | null>(null);
  useEffect(() => {
    if (!open || creating || !chain?.id) {
      setVersions(null);
      setDraftRev(null);
      return;
    }
    let alive = true;
    void chainsApi
      .getChainVersions(chain.id)
      .then((v) => {
        if (!alive) return;
        setVersions(v);
        const latest = [...(v.revisions ?? [])]
          .filter((r) => r.state === 'draft' && r.spec_yaml)
          .sort((a, b) => b.rev - a.rev)[0];
        if (!latest || !latest.spec_yaml || latest.hash === v.live_hash) return;
        // 用户已开始编辑（脏态）时不覆盖；否则把草稿装载为基线，编辑器显示「草稿待发布」。
        if (editorDirty()) return;
        try {
          const parsed = parseChainSpec(latest.spec_yaml);
          setHistory(createHistory(parsed));
          setYamlText('');
          closeGuardRef.current = { slug: chain.slug, name: chain.name, description: chain.description, yaml: latest.spec_yaml };
          setDraftRev(latest.rev);
          message.info(`已加载未发布草稿 rev${latest.rev}；发布后才切换运行版本`);
        } catch {
          setDraftRev(null);
        }
      })
      .catch(() => {
        if (alive) {
          setVersions(null);
          setDraftRev(null);
        }
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, creating, chain?.id]);

  // 头部动作（抽屉 extra 与全页自定义头共用；全页头是 LoopForge 顶部工具条对位）。
  const headActions = (
    <Space>
      {onToggleFullPage && (
        <Tooltip title={fullPage ? '退出全屏，回到抽屉' : '全屏编辑（URL 可分享）'}>
          <Button
            aria-label={fullPage ? '退出全屏' : '全屏编辑'}
            icon={fullPage ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
            onClick={onToggleFullPage}
          />
        </Tooltip>
      )}
      <Button onClick={attemptClose}>{fullPage ? '关闭' : '取消'}</Button>
      {creating ? (
        <Tooltip title={canSave ? '' : slugInvalid ? 'slug 须匹配 workflow/custom/[a-z0-9-]+' : '存在校验问题，见右侧清单'}>
          <Badge count={problems.length} size="small" style={{ fontSize: 10 }}>
            <Button type="primary" loading={saving} disabled={!canSave} onClick={() => void saveDraft()}>
              创建
            </Button>
          </Badge>
        </Tooltip>
      ) : (
        <>
          <Tooltip title={!canSave ? '存在校验问题，见右侧清单' : !editorDirty() ? '没有未保存修改' : '保存为草稿修订；发布后运行面才切换'}>
            <Badge count={problems.length} size="small" style={{ fontSize: 10 }}>
              <Button loading={saving} disabled={!canSave || !editorDirty()} onClick={() => void saveDraft()}>
                保存草稿
              </Button>
            </Badge>
          </Tooltip>
          <Tooltip title={versions?.revisions?.length ? '发布最新草稿为运行版本' : '先保存草稿再发布'}>
            <Button
              type="primary"
              loading={publishing}
              disabled={!canSave || !versions?.revisions?.length}
              onClick={() => void publish()}
            >
              发布
            </Button>
          </Tooltip>
        </>
      )}
    </Space>
  );

  return (
    <VarKeysProvider>
    <Drawer
      title={fullPage ? null : creating ? '新建工作流（画布）' : `编辑工作流：${chain?.slug ?? ''}`}
      size={fullPage ? viewportW : Math.min(1180, viewportW - 48)}
      className={fullPage ? 'chain-editor-fullpage' : undefined}
      closable={!fullPage}
      open={open}
      destroyOnHidden
      onClose={attemptClose}
      extra={fullPage ? null : headActions}
    >
      <div className={fullPage ? 'lf-flow-body' : undefined} style={{ display: 'flex', flexDirection: 'column', gap: 8, height: '100%' }}>
        {fullPage && (
          <div className="lf-flow-head">
            <button
              type="button"
              className="lf-flow-ident"
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen((v) => !v)}
            >
              <span className="lf-flow-tile"><ApartmentOutlined /></span>
              <span className="lf-flow-ident-text">
                <span className="lf-flow-name">{creating ? '新建工作流' : name || chain?.slug || '未命名工作流'}</span>
                <span className="lf-flow-meta">
                  <span className={`lf-flow-pill${versions?.drifted ? ' is-drift' : versions?.published_rev ? ' is-ok' : ''}`}>
                    {creating ? '草稿' : versions?.drifted ? '漂移' : versions?.published_rev ? '已发布' : '未发布'}
                  </span>
                  {versions?.published_rev ? <span>v{versions.published_rev}</span> : null}
                  <span>· {nodeCount} 步</span>
                  {draftRev ? <span>· 草稿 rev{draftRev}</span> : null}
                  {creating ? null : <span>· {slug}</span>}
                </span>
              </span>
            </button>
            <span className="lf-flow-head-sp" />
            <div className="lf-flow-tools">
              <Tooltip title="展开/收起流程元数据设置">
                <Button size="small" onClick={() => setSettingsOpen((v) => !v)}>流程设置</Button>
              </Tooltip>
              {!creating && <Button size="small" onClick={() => setVersionsOpen(true)}>版本</Button>}
              {headActions}
            </div>
          </div>
        )}
        {legacyV2 ? (
          <Alert
            type="error"
            showIcon
            title="该工作流是 v2 旧模型（已退役）"
            description={`${legacyV2}。数据已作废：可在列表删除后按 v3 新建；下方只读展示原定义便于留档。`}
          />
        ) : (
          <>
        <div className="nl-ai-strip" ref={nlStripRef}>
          <div className="nl-ai-strip-head">
            <ThunderboltOutlined />
            <Typography.Text strong style={{ fontSize: 12 }}>
              {creating ? '用一句话创建' : 'AI 修改工作流'}
            </Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              {creating
                ? '可跳过——生成草稿回填后可修改，人工确认后才保存；不满意可改话术重新生成'
                : '用一句话描述要改什么，AI 基于当前 YAML 产出修改稿并替换画布（可撤销，人工审阅后保存）'}
            </Typography.Text>
          </div>
          <Input.Search
            enterButton={nl.nlLoading ? '生成中…' : creating ? '生成草稿' : '应用修改'}
            disabled={nl.nlLoading}
            value={nl.nlText}
            onChange={(e) => nl.setNlText(e.target.value)}
            onSearch={() => nl.generateDraft()}
            maxLength={1000}
            placeholder={
              creating
                ? '例：先做内存分析，发现泄漏就通知我，最后生成一份处置建议'
                : '例：在最后加一个人工审批节点；把通知文案改成…'
            }
          />
          {nl.nlIssues && (
            <Alert
              type="error"
              showIcon
              closable
              onClose={() => nl.setNlIssues(null)}
              style={{ margin: 0 }}
              message={creating ? '生成的草稿未过校验' : '生成的修改稿未过校验'}
              description={
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {nl.nlIssues.map((iss, k) => (
                    <li key={k}>{iss}</li>
                  ))}
                </ul>
              }
            />
          )}
        </div>
        {(!fullPage || settingsOpen) && (
        <div className="dag-meta">
          <div className="dag-field dag-field--slug">
            <span className="dag-field-label">slug</span>
            <Input
              size="small"
              disabled={!creating}
              value={slug}
              placeholder="workflow/custom/disk-triage"
              onChange={(e) => { slugTouchedRef.current = true; setSlug(e.target.value); }}
              status={slugInvalid ? 'error' : undefined}
            />
            {slugInvalid && (
              <span className="dag-field-error">格式须匹配 workflow/custom/[a-z0-9-]+</span>
            )}
          </div>
          <div className="dag-field">
            <span className="dag-field-label">名称</span>
            <Input
              size="small"
              value={name}
              onChange={(e) => {
                const v = e.target.value;
                setName(v);
                // 新建态且 slug 未被定过：名称→slug 自动派生（只取 ascii，中文名派生空则不动）
                if (creating && !slugTouchedRef.current) {
                  const hint = slugHintOf(v);
                  if (hint) setSlug(`workflow/custom/${hint}`);
                }
              }}
            />
          </div>
          {creating && (
            <div className="dag-field">
              <span className="dag-field-label">团队</span>
              <Select
                size="small"
                style={{ minWidth: 150 }}
                allowClear={isAdmin}
                placeholder={isAdmin ? '团队（空=全局）' : '所属团队（必选）'}
                value={teamId}
                onChange={(v) => setTeamId(v)}
                options={teamOptions}
              />
            </div>
          )}
          <div className="dag-field dag-field--grow">
            <span className="dag-field-label">描述</span>
            <Input
              size="small"
              value={description}
              placeholder="告警进来自动分诊，低置信才人工介入"
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          {!creating && !fullPage && (
            <Space size={6}>
              {draftRev && (
                <Tooltip title="草稿已保存但尚未发布；发布后运行面才切换">
                  <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                    草稿 rev{draftRev} 待发布
                  </Tag>
                </Tooltip>
              )}
              {versions && (
                <Tooltip
                  title={
                    versions.drifted
                      ? '已发布哈希与运行时不一致（漂移）——发布或回滚可修复'
                      : versions.published_rev
                        ? `已发布 v${versions.published_rev}`
                        : '尚未发布过（保存只写草稿修订，发布后运行面才生效）'
                  }
                >
                  <Tag
                    color={versions.drifted ? 'orange' : versions.published_rev ? 'green' : 'default'}
                    style={{ marginInlineEnd: 0 }}
                  >
                    {versions.published_rev ? `v${versions.published_rev}` : '未发布'}
                    {versions.drifted ? ' · 漂移' : ''}
                  </Tag>
                </Tooltip>
              )}
              <Button size="small" onClick={() => setVersionsOpen(true)}>
                版本
              </Button>
            </Space>
          )}
          <Segmented
            value={mode}
            onChange={(v) => switchMode(v as 'canvas' | 'yaml')}
            options={[
              { value: 'canvas', label: '拓扑画布', icon: <ApartmentOutlined /> },
              { value: 'yaml', label: 'YAML', icon: <CodeOutlined /> },
            ]}
          />
        </div>
        )}

        {mode === 'canvas' && canvasView === 'check' ? (
          <ChainCheckPanel
            problems={problems}
            serverCheck={serverCheck}
            onLocate={locateIssue}
            onBack={() => setCanvasView('canvas')}
          />
        ) : mode === 'canvas' ? (
          <div className={`dag-main${fullPage && inspectorOpen ? ' dag-main--has-panel' : ''}`}>
            {/* 左竖节点库（LF palette 对位）：搜索/折叠/拖放落位——与工具栏下拉同源
                （GRAPH_TYPE_OPTIONS/TYPE_ICONS/addGraphNodeOfType）。 */}
            <div className={`dag-palette${paletteOpen ? '' : ' dag-palette--collapsed'}`} aria-label="节点库">
              <div className="dag-palette-head">
                {paletteOpen && (
                  <Input
                    size="small"
                    allowClear
                    prefix={<SearchOutlined />}
                    placeholder="搜索节点"
                    value={paletteQ}
                    onChange={(e) => setPaletteQ(e.target.value)}
                  />
                )}
                <Button
                  size="small"
                  type="text"
                  aria-label={paletteOpen ? '收起节点库' : '展开节点库'}
                  icon={paletteOpen ? <MenuFoldOutlined /> : <MenuUnfoldOutlined />}
                  onClick={togglePaletteOpen}
                />
              </div>
              <div className="dag-palette-list">
                {!paletteOpen && (
                  <>
                    {paletteOptions.map(renderPaletteNodeCard)}
                    {expertPaletteOptions.map(renderPaletteExpertCard)}
                  </>
                )}
                {paletteOpen && (
                  <>
                    {paletteGroups.map((g) => {
                      const collapsed = !!paletteGroupsCollapsed[g.key] && !paletteQ.trim();
                      return (
                        <div key={g.key} className="dag-palette-group">
                          <button
                            type="button"
                            className="dag-palette-gh dag-palette-gh--toggle"
                            aria-expanded={!collapsed}
                            onClick={() => togglePaletteGroup(g.key)}
                          >
                            <span className="dag-palette-caret">{collapsed ? '▸' : '▾'}</span>
                            {g.label}
                            <span className="dag-palette-gh-count">{g.options.length}</span>
                          </button>
                          {!collapsed && g.options.map(renderPaletteNodeCard)}
                        </div>
                      );
                    })}
                    {expertPaletteOptions.length > 0 && (() => {
                      const collapsed = !!paletteGroupsCollapsed.experts && !paletteQ.trim();
                      return (
                        <div className="dag-palette-group">
                          <button
                            type="button"
                            className="dag-palette-gh dag-palette-gh--toggle"
                            aria-expanded={!collapsed}
                            onClick={() => togglePaletteGroup('experts')}
                          >
                            <span className="dag-palette-caret">{collapsed ? '▸' : '▾'}</span>
                            专家
                            <span className="dag-palette-gh-count">{expertPaletteOptions.length}</span>
                          </button>
                          {!collapsed && expertPaletteOptions.map(renderPaletteExpertCard)}
                        </div>
                      );
                    })()}
                    {paletteGroups.length === 0 && expertPaletteOptions.length === 0 && (
                      <div className="dag-palette-empty">没有匹配节点</div>
                    )}
                  </>
                )}
              </div>
            </div>
            <div className="dag-canvas-col">
              {fullPage && (
                <div className="lf-flow-tr">
                  <Segmented
                    size="small"
                    value={canvasView}
                    onChange={(v) => setCanvasView(v as 'canvas' | 'check')}
                    options={[
                      { value: 'canvas', label: '画布' },
                      { value: 'check', label: '配置检查' },
                    ]}
                  />
                  <Button size="small" icon={<SafetyOutlined />} loading={validating} onClick={() => void serverValidate()}>
                    校验
                  </Button>
                </div>
              )}
              <div className="dag-toolbar">
                <div className="dag-toolbar-group">
                  <Dropdown
                    menu={{
                      items: GRAPH_TYPE_OPTIONS.map((o) => ({ key: o.value, label: o.label, icon: TYPE_ICONS[o.value as ChainNodeType] })),
                      onClick: ({ key }) => graphEdit.addGraphNodeOfType(key),
                    }}
                  >
                    <Button size="small" type="primary" ghost icon={<PlusOutlined />} aria-label="添加节点">
                      {selected ? '在此之后添加节点' : '添加节点'}
                    </Button>
                  </Dropdown>
                  <Tooltip title="连线模式：点源节点 → 选端口 → 点目标节点（成环的连线会被拒绝）">
                    <Button
                      size="small"
                      type={conn.connectMode ? 'primary' : 'default'}
                      icon={<DeploymentUnitOutlined />}
                      aria-label="连线模式"
                      onClick={() => conn.toggleConnectMode()}
                    >
                      连线模式
                    </Button>
                  </Tooltip>
                  <Tooltip title="清除手工位置，按拓扑重新自动布局（可撤销）">
                    <Button size="small" icon={<CompressOutlined />} aria-label="自动整理" onClick={() => graphEdit.clearNodePositions()}>
                      自动整理
                    </Button>
                  </Tooltip>
                </div>
                <span className="dag-toolbar-sep" />
                <Tooltip title="撤销（⌘Z / Ctrl+Z；⇧⌘Z 重做）">
                  <Button size="small" aria-label="撤销" icon={<UndoOutlined />} disabled={!historyCanUndo(history)} onClick={undoSpec} />
                </Tooltip>
                <Tooltip title="重做（⇧⌘Z / Ctrl+Shift+Z）">
                  <Button size="small" aria-label="重做" icon={<RedoOutlined />} disabled={!historyCanRedo(history)} onClick={redoSpec} />
                </Tooltip>
                {fullPage && (
                  <>
                    <span className="dag-toolbar-sep" />
                    <Tooltip title="缩小（滚轮同样可缩放）">
                      <Button size="small" aria-label="缩小画布" icon={<MinusOutlined />} onClick={() => canvasRef.current?.zoom(1 / 1.2)} />
                    </Tooltip>
                    <Tooltip title="重置为 100%">
                      <Button size="small" type="text" aria-label="重置缩放" onClick={() => canvasRef.current?.zoom(1 / Math.max(0.01, zoomPct))}>
                        {Math.round(zoomPct * 100)}%
                      </Button>
                    </Tooltip>
                    <Tooltip title="放大（滚轮同样可缩放）">
                      <Button size="small" aria-label="放大画布" icon={<PlusOutlined />} onClick={() => canvasRef.current?.zoom(1.2)} />
                    </Tooltip>
                    <Tooltip title="适应画布">
                      <Button size="small" aria-label="适应画布" icon={<ExpandOutlined />} onClick={() => canvasRef.current?.fit()} />
                    </Tooltip>
                    <Tooltip title={minimapOn ? '隐藏小地图' : '显示小地图'}>
                      <Button size="small" aria-label="小地图" icon={<BorderOutlined />} onClick={toggleMinimap} />
                    </Tooltip>
                  </>
                )}
                <span className="dag-toolbar-sep" />
                <span className="dag-toolbar-spacer" />
                {multiSelected.length > 0 && (
                  <>
                    <Tag color="blue">已框选 {multiSelected.length} 个节点</Tag>
                    <Popconfirm title={`删除这 ${multiSelected.length} 个节点（连带摘掉它们的出入边，可撤销）？`} onConfirm={() => graphEdit.removeMultiSelected()}>
                      <Button size="small" danger icon={<DeleteOutlined />}>
                        批量删除
                      </Button>
                    </Popconfirm>
                    <Button size="small" onClick={() => setMultiSelected([])}>
                      取消框选
                    </Button>
                  </>
                )}
                <span className={nodeCount > nodeBudget ? 'dag-count dag-count--over' : 'dag-count'}>
                  节点 {nodeCount}/{nodeBudget}
                </span>
                {!fullPage && (
                  <>
                    <Segmented
                      size="small"
                      value={canvasView}
                      onChange={(v) => setCanvasView(v as 'canvas' | 'check')}
                      options={[
                        { value: 'canvas', label: '画布' },
                        { value: 'check', label: '配置检查' },
                      ]}
                    />
                    <Button size="small" icon={<SafetyOutlined />} loading={validating} onClick={() => void serverValidate()}>
                      服务端校验
                    </Button>
                  </>
                )}
              </div>
              {conn.connectMode && (
                <div className="dag-hintbar">
                  <span>
                    {conn.connectFrom
                      ? `连线中：源 ${conn.connectFrom}（端口 ${conn.connectPort}）——点击目标节点完成，成环的连线会被拒绝`
                      : '连线模式：先点源节点；或选中节点后在右侧面板点「从该节点连出」'}
                  </span>
                  <Button size="small" type="link" style={{ padding: 0 }} onClick={() => conn.endConnect()}>
                    取消连线（Esc）
                  </Button>
                </div>
              )}
              <div
                className="dag-canvas-wrap"
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes('application/x-bianque-chain-node')) e.preventDefault();
                }}
                onDrop={(e) => {
                  const raw = e.dataTransfer.getData('application/x-bianque-chain-node');
                  if (!raw) return;
                  e.preventDefault();
                  const isExpert = raw.startsWith('expert:');
                  const type = isExpert ? 'agent' : raw;
                  const agent = isExpert ? raw.slice('expert:'.length) : undefined;
                  const p = canvasRef.current?.toWorld(e.clientX, e.clientY);
                  graphEdit.addGraphNodeOfType(type, p ? { x: p.x - 120, y: p.y - 40 } : undefined, agent);
                }}
              >
                <ChainCanvas
                  ref={canvasRef}
                  spec={spec}
                  expertNames={expertNames}
                  problems={problems}
                  selected={selected}
                  onSelect={onCanvasSelect}
                  selectedEdge={selectedEdge}
                  onSelectEdge={selectEdge}
                  connecting={conn.connectFrom}
                  multiSelected={multiSelected}
                  onBoxSelect={onBoxSelect}
                  connectable
                  onNodeMove={(id, pos) => graphEdit.moveGraphNode(id, pos)}
                  onConnectDragStart={(id, port) => conn.beginConnect(id, port)}
                  onConnectDragEnd={(to) => {
                    // 拖到自身/空白=取消；命中别的节点=完成连线（成环由 hook 拒绝并提示）
                    if (to && to !== conn.connectFrom) conn.completeConnect(to);
                    else conn.endConnect();
                  }}
                  fitKey={open ? (creating ? 'new' : chain?.id ?? '') : 'closed'}
                  onViewChange={setZoomPct}
                  refitOnResize
                  showMinimap={minimapOn}
                  onNodeContextMenu={(id, x, y) => setCtxMenu({ id, x, y })}
                />
                {ctxMenu && (
                  <div
                    className="dag-ctx-menu"
                    role="menu"
                    aria-label="节点操作"
                    style={{
                      left: Math.min(ctxMenu.x, Math.max(8, window.innerWidth - 180)),
                      top: Math.min(ctxMenu.y, Math.max(8, window.innerHeight - 140)),
                    }}
                    onContextMenu={(e) => e.preventDefault()}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        graphEdit.duplicateGraphNodeById(ctxMenu.id);
                        setCtxMenu(null);
                      }}
                    >
                      复制节点
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setSelected(ctxMenu.id);
                        setSelectedEdge(null);
                        setCtxMenu(null);
                      }}
                    >
                      打开属性
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="dag-ctx-menu-danger"
                      onClick={() => {
                        graphEdit.removeGraphNodeById(ctxMenu.id);
                        setCtxMenu(null);
                      }}
                    >
                      删除节点
                    </button>
                  </div>
                )}
                <div className="dag-zoom-pill">
                  <Tooltip title="适应画布">
                    <Button size="small" type="text" aria-label="适应画布" icon={<ExpandOutlined />} onClick={() => canvasRef.current?.fit()} />
                  </Tooltip>
                  <span className="dag-zoom-pill-sep" />
                  <Tooltip title="缩小（滚轮同样可缩放）">
                    <Button size="small" type="text" aria-label="缩小画布" icon={<MinusOutlined />} onClick={() => canvasRef.current?.zoom(1 / 1.2)} />
                  </Tooltip>
                  <Tooltip title="重置为 100%">
                    <Button size="small" type="text" aria-label="重置缩放" onClick={() => canvasRef.current?.zoom(1 / Math.max(0.01, zoomPct))}>
                      {Math.round(zoomPct * 100)}%
                    </Button>
                  </Tooltip>
                  <Tooltip title="放大（滚轮同样可缩放）">
                    <Button size="small" type="text" aria-label="放大画布" icon={<PlusOutlined />} onClick={() => canvasRef.current?.zoom(1.2)} />
                  </Tooltip>
                  <span className="dag-zoom-pill-sep" />
                  <Tooltip title={minimapOn ? '隐藏小地图' : '显示小地图'}>
                    <Button
                      size="small"
                      type="text"
                      aria-label="小地图"
                      icon={<BorderOutlined />}
                      onClick={toggleMinimap}
                    />
                  </Tooltip>
                </div>
              </div>
            </div>

            <div
              className={`dag-panel${
                fullPage && !selectedGraphNode && !selectedEdgeVM && !conn.connectFrom ? ' dag-panel--hidden' : ''
              }`}
            >
              {(
                conn.connectFrom ? (
                  <div className="dag-branches">
                    <Typography.Text strong style={{ fontSize: 12 }}>
                      连线
                    </Typography.Text>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      源节点 {conn.connectFrom}（端口 {conn.connectPort}）——点击画布上的目标节点完成连线；会成环的连线会被拒绝。
                    </Typography.Text>
                    <Select
                      style={{ width: '100%', marginTop: 4 }}
                      value={conn.connectPort}
                      options={connectPortOptions.map((p) => ({
                        value: p,
                        label: p === GRAPH_PORT_OUT ? 'out（普通出边）' : p === GRAPH_PORT_FAIL ? 'fail（错误分支）' : `${p}（case 分支）`,
                      }))}
                      onChange={conn.setConnectPort}
                    />
                    <Button
                      size="small"
                      block
                      style={{ marginTop: 4 }}
                      onClick={() => conn.endConnect()}
                    >
                      结束连线
                    </Button>
                  </div>
                ) : selectedGraphNode ? (
                  <>
                    <Space size={6} style={{ marginBottom: 8 }}>
                      <Tag color={chainTypeMeta(graphNodeType(selectedGraphNode))?.color} style={{ margin: 0 }}>
                        {chainTypeMeta(graphNodeType(selectedGraphNode))?.label}
                      </Tag>
                      <Typography.Text type="secondary" code style={{ fontSize: 12 }}>
                        {selectedGraphNode.id}
                      </Typography.Text>
                    </Space>
                    <GraphNodePropPanel
                      node={selectedGraphNode}
                      nodes={spec.nodes ?? []}
                      edges={spec.edges ?? []}
                      experts={experts}
                      mcps={mcps}
                      chainOptions={chainOptions}
                      onChange={graphEdit.updateGraphNode}
                      onRename={(newId) => graphEdit.renameGraphNodeById(selectedGraphNode.id, newId)}
                      onRenameCase={(oldCaseId, newCaseId) =>
                        graphEdit.renameGraphCaseById(selectedGraphNode.id, oldCaseId, newCaseId)
                      }
                      onRemoveCase={(caseId) => graphEdit.removeGraphCaseById(selectedGraphNode.id, caseId)}
                    />
                    <Space size={4} style={{ marginTop: 8 }} wrap>
                      <Tooltip title="以该节点为源发起连线（等效：开连线模式后点它）——再点目标节点完成">
                        <Button size="small" icon={<DeploymentUnitOutlined />} onClick={() => conn.beginConnect(selectedGraphNode.id)}>
                          从该节点连出
                        </Button>
                      </Tooltip>
                      <Tooltip title="复制节点配置（不含连线；新节点自动避让 id）">
                        <Button size="small" icon={<CopyOutlined />} onClick={() => graphEdit.duplicateGraphNodeById(selectedGraphNode.id)}>
                          复制节点
                        </Button>
                      </Tooltip>
                      <Popconfirm title="删除该节点（连带摘掉它的出入边）？" onConfirm={() => graphEdit.removeGraphNodeById(selectedGraphNode.id)}>
                        <Button size="small" danger icon={<StopOutlined />}>
                          删除
                        </Button>
                      </Popconfirm>
                    </Space>
                  </>
                ) : selectedEdgeVM ? (
                  <div>
                    <Typography.Text strong>边</Typography.Text>
                    <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
                      {selectedEdgeVM.from} → {selectedEdgeVM.to}
                      {selectedEdgeVM.port ? `（端口 ${selectedEdgeVM.port}）` : '（端口 out）'}
                    </Typography.Text>
                    <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 6 }}>
                      改终点：重新连到别的节点（成环会被拒绝并说明原因）。
                    </Typography.Text>
                    <Select
                      style={{ width: '100%', marginTop: 4 }}
                      showSearch
                      placeholder="改终点为…"
                      value={null}
                      options={reconnectTargetOptions.map((id) => ({ value: id, label: id }))}
                      onChange={(v) => graphEdit.reconnectEdgeTo(String(v))}
                      popupMatchSelectWidth={false}
                    />
                    <div style={{ marginTop: 10 }}>
                      <EdgeConditionPanel
                        edge={selectedEdgeVM}
                        source={edgeSourceNode}
                        onChange={graphEdit.updateSelectedEdge}
                      />
                    </div>
                    <Button size="small" danger icon={<StopOutlined />} style={{ marginTop: 8 }} onClick={() => graphEdit.removeSelectedEdge()}>
                      删除这条边
                    </Button>
                  </div>
                ) : (
                  <>
                    <Typography.Text strong>节点属性</Typography.Text>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      点击画布节点编辑；点画布上的边可断边/改终点；「连线模式」用来连边；Shift+拖拽可框选多个节点。
                    </Typography.Text>
                  </>
                )
              )}
              <div style={{ marginTop: 12 }}>
                <Typography.Text strong style={{ fontSize: 12 }}>
                  校验清单（保存前预检，服务端仍全量校验）
                </Typography.Text>
                {problems.length === 0 ? (
                  <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
                    ✓ 无问题
                  </Typography.Text>
                ) : (
                  <ul className="dag-problems">
                    {problems.map((p, i) => {
                      const loc = issueLocate(p);
                      return (
                        <li
                          key={i}
                          style={loc.target ? { cursor: 'pointer' } : undefined}
                          onClick={() => {
                            if (!loc.target) return;
                            if (loc.path) setSelected(loc.path);
                            else if (loc.edgeIdx !== null) selectEdge(`e${loc.edgeIdx}`);
                          }}
                          title={loc.target ? '点击定位该节点' : undefined}
                        >
                          {p}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {serverCheck &&
                  (serverCheck.ok ? (
                    <Alert
                      type="success"
                      showIcon
                      style={{ marginTop: 8 }}
                      title="服务端校验通过，链结构如下"
                      description={
                        <pre className="mono" style={{ margin: 0, fontSize: 12, whiteSpace: 'pre-wrap' }}>
                          {serverCheck.outline}
                        </pre>
                      }
                    />
                  ) : (
                    <Alert
                      type="error"
                      showIcon
                      style={{ marginTop: 8 }}
                      title="服务端校验未通过"
                      description={
                        <ul style={{ margin: 0, paddingLeft: 18 }}>
                          {serverCheck.issues.map((iss: string, k: number) => {
                            const loc = issueLocate(iss);
                            return (
                              <li
                                key={k}
                                style={{ fontSize: 12, ...(loc.target ? { cursor: 'pointer' } : {}) }}
                                onClick={() => {
                                  if (!loc.target) return;
                                  if (loc.path) setSelected(loc.path);
                                  else if (loc.edgeIdx !== null) selectEdge(`e${loc.edgeIdx}`);
                                }}
                                title={loc.target ? '点击定位该节点' : undefined}
                              >
                                {iss}
                              </li>
                            );
                          })}
                        </ul>
                      }
                    />
                  ))}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="dag-hintbar dag-hintbar--neutral">
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                YAML 编辑中：切回「拓扑画布」或点「应用到画布」时解析并作为一步撤销入栈；解析失败会留在本页修复。
              </Typography.Text>
              <Button size="small" onClick={() => switchMode('canvas')}>
                应用到画布
              </Button>
            </div>
            <Input.TextArea
              style={{ flex: 1, fontFamily: 'monospace', fontSize: 12 }}
              value={yamlText}
              onChange={(e) => setYamlText(e.target.value)}
              placeholder="链定义 YAML（slug/version/nodes/edges）"
            />
            <div className="dag-yaml-validate" aria-label="YAML 校验清单" style={{ marginTop: 8 }}>
              {yamlParse.error ? (
                <Alert type="error" showIcon title="YAML 解析失败" description={yamlParse.error} />
              ) : problems.length === 0 ? (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  ✓ YAML 结构校验通过（服务端仍全量校验）
                </Typography.Text>
              ) : (
                <>
                  <Typography.Text strong style={{ fontSize: 12 }}>
                    YAML 校验清单（{problems.length} 项，保存前预检）
                  </Typography.Text>
                  <ul className="dag-problems">
                    {problems.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </>
        )}
          </>
        )}
      </div>
    </Drawer>
    {chain && (
      <ChainVersionsDrawer chainID={chain.id} open={versionsOpen} onClose={() => setVersionsOpen(false)} />
    )}
    </VarKeysProvider>
  );
}
