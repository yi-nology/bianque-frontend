// 需求页（M2c，frontend issue #3）：需求列表 + 看板聚合 + 详情抽屉。
//
// 产品语义（后端 M1b 契约，wire=types/api/requirements.ts）：
//   - status=工作流态 open/in_progress/done/cancelled/failed（done 仅经交付判定）；
//   - delivery_state=独立维度 ''|delivered|reopened（done 挂新会话=复发）；
//   - run_state=后端从关联会话派生的运行态徽标——前端零聚合直接消费。
//
// 本页形态：顶部看板计数条（board 端点计数，点击切换过滤=看板聚合最小形态；
// 列式 kanban（拖动改状态，非法迁移由后端 legalTransition 判 409）+ keyset 分页列表
// + 详情抽屉（关联会话+四操作）。
import { App as AntApp, Button, Drawer, Dropdown, Form, Input, Modal, Popconfirm, Segmented, Select, Space, Table, Tag, Tooltip } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { MenuProps } from 'antd';
import { MoreOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { errMsg } from '../../api/client';
import {
  createRequirement, deleteRequirement, deliverRequirement, dispatchRequirement, getRequirement,
  getRequirementBoard, linkRequirement, listRequirements, unlinkRequirement, updateRequirement,
  type ListRequirementsOpts, type RequirementBoard, type RequirementView,
} from '../../api/requirements';
import { listChains } from '../../api/chains';
import type { ChainTemplateView } from '../../types/api';
import { fmtDateTime } from '../../utils/datetime';
import { usePersistedState } from '../../hooks/usePersistedState';
import { EmptyState, ErrorState } from '../shared/StateViews';
import { SessionStatusTag } from '../shared/StatusTag';
import { useAssetNav } from '../../store/assetNavStore';
import { useComposerDraftStore } from '../../store/composerDraftStore';
import { useSessionWatch } from '../../hooks/useSessionWatch';

const STATUS_META: Record<string, { label: string; color: string }> = {
  open: { label: '待处理', color: 'default' },
  in_progress: { label: '处理中', color: 'processing' },
  done: { label: '已闭环', color: 'success' },
  cancelled: { label: '已取消', color: 'default' },
  failed: { label: '失败关闭', color: 'error' },
};
const PRIORITY_META: Record<string, { label: string; color: string }> = {
  low: { label: '低', color: 'default' },
  medium: { label: '中', color: 'blue' },
  high: { label: '高', color: 'orange' },
  urgent: { label: '紧急', color: 'red' },
};
const RUN_STATE_META: Record<string, { label: string; color: string }> = {
  running: { label: '运行中', color: 'processing' },
  awaiting_approval: { label: '待审批', color: 'warning' },
  pending_clarify: { label: '待澄清', color: 'gold' },
};
const SOURCE_LABEL: Record<string, string> = {
  webhook: '事件源', ticket: '工单', im: 'IM', manual: '手动',
};
const BOARD_STATUSES = ['open', 'in_progress', 'done', 'cancelled', 'failed'] as const;
// 责任人筛选哨兵：选中=unassigned=1（owner 为空）；其余值按 owner 精确匹配。
const UNASSIGNED = '__unassigned__';
const RUN_STATE_FILTERS = [
  { value: 'running', label: '运行中' },
  { value: 'awaiting_approval', label: '待审批' },
  { value: 'pending_clarify', label: '待澄清' },
  { value: 'none', label: '无运行' },
];

interface Filters {
  status?: string;
  priority?: string;
  team?: string;
  q?: string;
  assignee?: string;
  // 运行态为派生字段（后端只给行级 run_state），列表/看板都按客户端过滤。
  runState?: string;
}

// 过滤器 → 服务端查询参数（分页续页与首页同口径；哨兵值不落 wire）。
function toServerOpts(f: Filters, cursor?: string, limit = 50): ListRequirementsOpts {
  return {
    cursor,
    limit,
    status: f.status,
    priority: f.priority,
    team: f.team,
    q: f.q,
    assignee: f.assignee === UNASSIGNED ? undefined : f.assignee,
    unassigned: f.assignee === UNASSIGNED || undefined,
  };
}

export function RequirementsView() {
  const { message, modal } = AntApp.useApp();
  const openSession = useAssetNav((s) => s.openSession);
  const openWelcome = useAssetNav((s) => s.openWelcome);
  const [rows, setRows] = useState<RequirementView[]>([]);
  const [next, setNext] = useState('');
  const [loading, setLoading] = useState(false);
  // 失败面独立成框（M2d 三态）：列表首载失败且无存量行 → ErrorState（可重试）；
  // 看板各列独立失败仍按降级纪律静默占位（不互相拖垮），计数条失败降级 null。
  const [loadError, setLoadError] = useState('');
  const [board, setBoard] = useState<RequirementBoard | null>(null);
  const [filters, setFilters] = useState<Filters>({});
  // 搜索框受控值 + 350ms 防抖落 filters（LoopForge 需求页输入即搜；标题模糊由服务端判）。
  const [searchText, setSearchText] = useState('');
  // 列表多选（批量删除）：rowKey=requirement_id。
  const [selected, setSelected] = useState<React.Key[]>([]);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [detail, setDetail] = useState<RequirementView | null>(null);
  const [linkSID, setLinkSID] = useState('');
  // 详情深链（M2c 挂账②清偿）：#/requirements/<id> 直达详情、刷新恢复、关闭回列表。
  // 与 #/sessions/<id> 同款形态（App 层正则先于 view hash 处理该前缀……需求前缀由本组件
  // 自行解释——assetNav 的 parseViewHash 只认 #/<key> 单段，三段式不冲突）。
  const detailIDRef = useRef<number | null>(null);
  // 视图切换（M2c 列式看板；拖动卡片跨列改状态，点击开详情抽屉）。
  // 视图模式落 localStorage（LoopForge issueView 对齐）——重载保持上次的 list/kanban。
  const [viewMode, setViewMode] = usePersistedState<'list' | 'kanban'>(
    'bq.requirements.viewMode', 'list', ['list', 'kanban'] as const,
  );
  const [kanban, setKanban] = useState<Record<string, RequirementView[]>>({});
  const [kanbanLoading, setKanbanLoading] = useState(false);
  // 看板拖动改状态（M2c 挂账）：HTML5 DnD 只做「挑卡片→落列」，合法性一律交后端
  // legalTransition（409 原样 toast）——done 仅经交付、cancelled 终态不被前端绕开。
  // 拖动源用 ref 而非 dataTransfer：拖拽语义不依赖序列化（也免 jsdom 无 DataTransfer）。
  const dragRef = useRef<RequirementView | null>(null);
  const [dragOver, setDragOver] = useState('');
  const [moving, setMoving] = useState<number | null>(null);
  // 新建需求（手动通道入口——M2c 走查补：此前 create 端点无 UI 消费，手动通道断头）。
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form] = Form.useForm<{ title: string; priority?: string; team_slug?: string; chain_slug?: string }>();
  // 编辑台账（frontend #7）：后端 UpdateRequirementReq 已支持 title/priority/owner，
  // 此前 UI 只发 status ⇒ 负责人不可改派、标题/优先级建单后不可纠错。状态仍走看板
  // 拖拽（legalTransition 409 单源），本弹窗只管台账字段。
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editForm] = Form.useForm<{ title: string; priority?: string; owner?: string }>();
  // 工作流模板目录（M4 模板市场，spec §6.3）：平台模板（team_id 空）+ 本队链 + 包链；
  // 停用模板不进候选。创建时选中即自动派发一次 LOOP；详情抽屉可手动再派发/换绑。
  const [chains, setChains] = useState<ChainTemplateView[]>([]);
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [dispatchForm] = Form.useForm<{ chain_slug?: string; input?: string }>();
  useEffect(() => {
    void listChains()
      .then((r) => setChains((r.chains ?? []).filter((c) => c.enabled)))
      .catch(() => setChains([])); // 模板目录失败不拖垮需求页（选择器退化为空）
  }, []);
  const chainOptions = chains.map((c) => ({
    value: c.slug,
    label: `${c.name} · ${c.team_id ? `团队 ${c.team_id}` : c.created_by.startsWith('pack:') ? '包链' : '平台模板'}`,
  }));
  const chainNameOf = (slug?: string) => chains.find((c) => c.slug === slug)?.name ?? slug ?? '';
  // 关联会话实时态（M2b 多会话只读投影分片）：列表摘要优先（全局轮询已含状态），
  // 列表窗外的老会话按 ID 补拉详情并轮询；不切主会话、不复制 sessionStore。
  const watched = useSessionWatch(detail?.session_ids ?? []);
  // 责任人候选：当前页 owner 去重 + 当前选中值（翻页后仍可见）+ 「未指派」。
  const assigneeOptions = useMemo(() => {
    const names = new Set(rows.map((r) => r.owner).filter((v): v is string => !!v));
    if (filters.assignee && filters.assignee !== UNASSIGNED) names.add(filters.assignee);
    return [
      ...Array.from(names).sort().map((v) => ({ value: v, label: v })),
      { value: UNASSIGNED, label: '未指派' },
    ];
  }, [rows, filters.assignee]);
  // 运行态是派生字段（后端行级 run_state，无服务端筛选面）：列表客户端过滤。
  const visibleRows = useMemo(() => {
    if (!filters.runState) return rows;
    if (filters.runState === 'none') return rows.filter((r) => !r.run_state);
    return rows.filter((r) => r.run_state === filters.runState);
  }, [rows, filters.runState]);

  const loadFirst = useCallback(async (f: Filters) => {
    setLoading(true);
    try {
      const r = await listRequirements(toServerOpts(f));
      setRows(r.items ?? []);
      setNext(r.next_cursor ?? '');
      // 过滤/搜索/刷新后旧选中可能已不在可见集：清空避免「看不见却被批量删」。
      setSelected([]);
      setLoadError('');
    } catch (e) {
      setLoadError(errMsg(e, '需求列表加载失败'));
      message.error(errMsg(e, '需求列表加载失败'));
    } finally {
      setLoading(false);
    }
  }, [message]);

  // 搜索防抖：输入 350ms 后落 filters 并重载首屏（与分页/看板同口径）。
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  useEffect(() => {
    const t = setTimeout(() => {
      const cur = filtersRef.current;
      const q = searchText.trim() || undefined;
      if ((cur.q ?? '') === (q ?? '')) return;
      const nf = { ...cur, q };
      setFilters(nf);
      void loadFirst(nf);
    }, 350);
    return () => clearTimeout(t);
  }, [searchText, loadFirst]);

  const loadMore = async () => {
    if (!next) return;
    setLoading(true);
    try {
      const r = await listRequirements(toServerOpts(filters, next));
      setRows((prev) => [...prev, ...(r.items ?? [])]);
      setNext(r.next_cursor ?? '');
    } catch (e) {
      message.error(errMsg(e, '加载更多失败'));
    } finally {
      setLoading(false);
    }
  };

  const loadBoard = useCallback(async () => {
    try {
      setBoard(await getRequirementBoard());
    } catch {
      setBoard(null); // 看板计数降级静默：列表仍可用
    }
  }, []);

  // 列式看板首屏：五状态各取首屏 20（并发；各列独立失败静默=空列占位，
  // 不互相拖垮——与列表/看板计数失败面分离的降级纪律）。搜索/责任人过滤沿用列表口径。
  const loadKanban = useCallback(async (f: Filters) => {
    setKanbanLoading(true);
    try {
      const results = await Promise.all(
        BOARD_STATUSES.map(async (st) => {
          try {
            const r = await listRequirements(toServerOpts({ ...f, status: st }, undefined, 20));
            return [st, r.items ?? []] as const;
          } catch {
            return [st, []] as const;
          }
        }),
      );
      setKanban(Object.fromEntries(results));
    } finally {
      setKanbanLoading(false);
    }
  }, []);
  useEffect(() => {
    if (viewMode === 'kanban') void loadKanban(filters);
  }, [viewMode, filters, loadKanban]);

  useEffect(() => {
    void loadFirst({});
    void loadBoard();
  }, [loadFirst, loadBoard]);

  // 深链恢复/监听：挂载时 #/requirements/<id> 直接拉详情；页面内 hash 变化（他处跳链）
  // 同样生效。id 非法/详情不存在=静默回列表（不打扰）。
  useEffect(() => {
    const read = () => {
      const m = window.location.hash.match(/^#\/requirements\/(\d+)$/);
      if (!m) return;
      const id = Number(m[1]);
      if (detailIDRef.current === id) return;
      void getRequirement(id)
        .then((r) => {
          setDetail(r);
          detailIDRef.current = r.requirement_id;
        })
        .catch(() => {
          history.replaceState(null, '', '#/requirements');
        });
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  const openDetail = (r: RequirementView) => {
    setDetail(r);
    detailIDRef.current = r.requirement_id;
    history.replaceState(null, '', `#/requirements/${r.requirement_id}`);
  };
  const closeDetail = () => {
    setDetail(null);
    detailIDRef.current = null;
    history.replaceState(null, '', '#/requirements');
  };

  const onDropTo = async (st: string) => {
    setDragOver('');
    const r = dragRef.current;
    dragRef.current = null;
    if (!r || r.status === st || moving !== null) return;
    setMoving(r.requirement_id);
    try {
      await updateRequirement({ requirement_id: r.requirement_id, status: st });
      message.success(`已移动到「${STATUS_META[st]?.label ?? st}」`);
      await refresh();
    } catch (e) {
      message.error(errMsg(e, '状态变更失败（done 仅经交付；cancelled 为终态）'));
    } finally {
      setMoving(null);
    }
  };

  const refresh = async () => {
    await Promise.all([
      loadFirst(filters),
      loadBoard(),
      viewMode === 'kanban' ? loadKanban(filters) : Promise.resolve(),
    ]);
    if (detail) {
      try {
        setDetail(await getRequirement(detail.requirement_id));
      } catch {
        setDetail(null);
      }
    }
  };

  const doDeliver = async (id: number) => {
    try {
      await deliverRequirement(id);
      message.success('已交付（done + delivered）');
      await refresh();
    } catch (e) {
      message.error(errMsg(e, '交付失败'));
    }
  };

  const doCreate = async () => {
    try {
      const v = await form.validateFields();
      setCreating(true);
      const r = await createRequirement({
        title: v.title.trim(),
        priority: v.priority ?? '',
        team_slug: v.team_slug?.trim() ?? '',
        chain_slug: v.chain_slug || undefined,
      });
      if (r.dispatch_error) {
        // 自动派发失败：需求已建（后端不回滚）——显式 toast 原因，详情里可重试派发。
        message.warning(`需求已创建，自动派发失败：${r.dispatch_error}`);
      } else if (v.chain_slug) {
        message.success('已创建需求并派发工作流');
      } else {
        message.success('已创建需求');
      }
      setCreateOpen(false);
      form.resetFields();
      await refresh();
    } catch (e) {
      if (e && typeof e === 'object' && 'errorFields' in e) return; // 表单校验错：留在弹窗
      message.error(errMsg(e, '创建失败'));
    } finally {
      setCreating(false);
    }
  };

  // 编辑台账字段（frontend #7）：空 owner=取消指派；状态不在此改（看板拖拽单源）。
  // 行内「编辑」先落详情再开弹窗（弹窗与详情抽屉同一编辑面）。
  const openEdit = (r?: RequirementView) => {
    const d = r ?? detail;
    if (!d) return;
    if (r) {
      setDetail(r);
      detailIDRef.current = r.requirement_id;
      history.replaceState(null, '', `#/requirements/${r.requirement_id}`);
    }
    editForm.setFieldsValue({
      title: d.title,
      priority: d.priority,
      owner: d.owner ?? '',
    });
    setEditOpen(true);
  };

  const doEdit = async () => {
    if (!detail) return;
    try {
      const v = await editForm.validateFields();
      setEditing(true);
      await updateRequirement({
        requirement_id: detail.requirement_id,
        title: v.title.trim(),
        priority: v.priority ?? '',
        owner: v.owner?.trim() ?? '',
      });
      message.success('已保存');
      setEditOpen(false);
      await refresh();
    } catch (e) {
      if (e && typeof e === 'object' && 'errorFields' in e) return; // 表单校验错：留在弹窗
      message.error(errMsg(e, '保存失败'));
    } finally {
      setEditing(false);
    }
  };

  // 手动（重新）派发工作流模板：建 chain 会话并回链（后端状态推进 open→in_progress /
  // done→reopened 同 LinkSession 口径）。换模板=选择其它候选，提交时回写绑定。
  const doDispatch = async () => {
    if (!detail) return;
    try {
      const v = await dispatchForm.validateFields();
      setDispatching(true);
      const r = await dispatchRequirement(detail.requirement_id, {
        chain_slug: v.chain_slug || detail.chain_slug || undefined,
        input: v.input?.trim() || undefined,
      });
      setDispatchOpen(false);
      message.success(`已派发工作流：会话 ${r.session_id}`);
      setDetail(r.requirement);
      await refresh();
    } catch (e) {
      if (e && typeof e === 'object' && 'errorFields' in e) return;
      message.error(errMsg(e, '派发失败'));
    } finally {
      setDispatching(false);
    }
  };

  const doDelete = async (id: number) => {
    try {
      await deleteRequirement(id, true);
      message.success('已删除');
      await refresh();
    } catch (e) {
      message.error(errMsg(e, '删除失败'));
    }
  };

  // 批量删除（LoopForge 需求列表多选）：逐行 force 删除，汇总成败，失败行保留选中。
  const doBatchDelete = async () => {
    if (selected.length === 0) return;
    setBatchDeleting(true);
    try {
      const ids = selected.map((k) => Number(k));
      const results = await Promise.allSettled(ids.map((id) => deleteRequirement(id, true)));
      const failed = ids.filter((_, i) => results[i].status === 'rejected');
      if (failed.length === 0) {
        message.success(`已删除 ${ids.length} 条需求`);
        setSelected([]);
      } else {
        message.warning(`已删除 ${ids.length - failed.length} 条，${failed.length} 条失败`);
        setSelected(failed.map((id) => String(id)));
      }
      await refresh();
    } finally {
      setBatchDeleting(false);
    }
  };

  // 状态动作：关闭（取消，终态）/重开（done→in_progress，后端 legalTransition 单源判定）。
  const doSetStatus = async (r: RequirementView, st: string, okText: string) => {
    try {
      await updateRequirement({ requirement_id: r.requirement_id, status: st });
      message.success(okText);
      await refresh();
    } catch (e) {
      message.error(errMsg(e, '状态变更失败（done 仅经交付；cancelled 为终态）'));
    }
  };
  const confirmClose = (r: RequirementView) => {
    modal.confirm({
      title: `关闭需求 #${r.requirement_id}？`,
      content: '取消为终态：关闭后不可重开（需重新建单）。',
      okText: '关闭需求',
      okButtonProps: { danger: true },
      onOk: () => doSetStatus(r, 'cancelled', '需求已关闭'),
    });
  };

  // 行内派发：先把行装入详情面，再开派发弹窗（模板选择/输入与详情抽屉同源）。
  const openDispatchFor = (r: RequirementView) => {
    setDetail(r);
    detailIDRef.current = r.requirement_id;
    history.replaceState(null, '', `#/requirements/${r.requirement_id}`);
    dispatchForm.setFieldsValue({ chain_slug: r.chain_slug, input: r.title });
    setDispatchOpen(true);
  };

  // 行内「更多」菜单：详情/编辑/派发/关闭或重开/删除（删除走 modal 二次确认）。
  const rowMenu = (r: RequirementView): MenuProps['items'] => {
    const terminal = r.status === 'done' || r.status === 'cancelled' || r.status === 'failed';
    return [
      { key: 'detail', label: '详情' },
      { key: 'edit', label: '编辑台账' },
      { key: 'dispatch', label: '派发工作流' },
      { type: 'divider' },
      { key: 'close', label: '关闭需求', disabled: terminal },
      { key: 'reopen', label: '重新打开', disabled: r.status !== 'done' },
      { key: 'delete', label: '删除', danger: true },
    ];
  };
  const onRowMenu = (r: RequirementView, key: string) => {
    switch (key) {
      case 'detail': openDetail(r); break;
      case 'edit': openEdit(r); break;
      case 'dispatch': openDispatchFor(r); break;
      case 'close': confirmClose(r); break;
      case 'reopen': void doSetStatus(r, 'in_progress', '需求已重新打开'); break;
      case 'delete':
        modal.confirm({
          title: `强制删除需求 #${r.requirement_id}？`,
          content: '将解除全部关联会话后删除该需求行。',
          okText: '删除',
          okButtonProps: { danger: true },
          onOk: () => doDelete(r.requirement_id),
        });
        break;
      default: break;
    }
  };

  const doLink = async () => {
    if (!detail || !linkSID.trim()) return;
    try {
      await linkRequirement(detail.requirement_id, linkSID.trim());
      setLinkSID('');
      message.success('已关联会话');
      await refresh();
    } catch (e) {
      message.error(errMsg(e, '关联失败（会话需存在且可见）'));
    }
  };

  const doUnlink = async (sid: string) => {
    if (!detail) return;
    try {
      await unlinkRequirement(detail.requirement_id, sid);
      message.success('已解除关联');
      await refresh();
    } catch (e) {
      message.error(errMsg(e, '解除失败'));
    }
  };

  const columns: ColumnsType<RequirementView> = [
    { title: '标题', dataIndex: 'title', ellipsis: true, render: (v: string, r) => <a onClick={() => openDetail(r)}>{v}</a> },
    {
      title: '状态', dataIndex: 'status', width: 100,
      render: (v: string) => <Tag color={STATUS_META[v]?.color}>{STATUS_META[v]?.label ?? v}</Tag>,
    },
    {
      title: '运行态', dataIndex: 'run_state', width: 100,
      render: (v?: string) =>
        v && RUN_STATE_META[v] ? <Tag color={RUN_STATE_META[v].color}>{RUN_STATE_META[v].label}</Tag> : <span style={{ color: 'var(--fn-text-tertiary)' }}>—</span>,
    },
    {
      title: '优先级', dataIndex: 'priority', width: 86,
      render: (v: string) => <Tag color={PRIORITY_META[v]?.color}>{PRIORITY_META[v]?.label ?? v}</Tag>,
    },
    { title: '负责人', dataIndex: 'owner', width: 120, ellipsis: true, render: (v?: string) => v || '—' },
    {
      title: '交付', dataIndex: 'delivery_state', width: 90,
      render: (v?: string) =>
        v === 'delivered' ? <Tag color="success">已交付</Tag> : v === 'reopened' ? <Tag color="warning">复发</Tag> : <span style={{ color: 'var(--fn-text-tertiary)' }}>—</span>,
    },
    {
      // 关联会话（0.9.0：列表/看板批量回填 session_ids）——行内直达最早关联会话。
      title: '会话', width: 86,
      render: (_, r) => {
        const ids = r.session_ids ?? [];
        if (ids.length === 0) return <span style={{ color: 'var(--fn-text-tertiary)' }}>—</span>;
        return (
          <Tooltip title={ids.join(' / ')}>
            <a onClick={() => openSession(ids[0])}>{ids.length} 个</a>
          </Tooltip>
        );
      },
    },
    { title: '来源', dataIndex: 'source_type', width: 86, render: (v: string) => SOURCE_LABEL[v] ?? v },
    { title: '更新时间', dataIndex: 'updated_at', width: 170, render: (v: string) => fmtDateTime(v) },
    {
      title: '操作', width: 150,
      render: (_, r) => (
        <Space size={4}>
          {r.status !== 'done' && r.status !== 'cancelled' ? (
            <Tooltip title="交付判定：报告确认/工单回写完成 → done+delivered">
              <Button size="small" type="link" onClick={() => void doDeliver(r.requirement_id)}>交付</Button>
            </Tooltip>
          ) : null}
          <Dropdown menu={{ items: rowMenu(r), onClick: ({ key }) => onRowMenu(r, key) }} trigger={['click']}>
            <Button size="small" type="text" aria-label={`更多操作 ${r.requirement_id}`} icon={<MoreOutlined />} />
          </Dropdown>
        </Space>
      ),
    },
  ];

  return (
    <div className="page">
      {/* 需求列表一体化面板（LF 需求列表对位）：面板头（标题/计数/主操作）→
          筛选条（搜索/责任人/运行态/优先级/团队）→ 状态计数条 → 列表/看板。 */}
      <div className="bq-list-panel">
        <div className="bq-list-panel-head">
          <div className="bq-list-panel-title">
            <b>需求列表</b>
            <span>
              {Object.values(board?.counts ?? {}).reduce((n, v) => n + v, 0)} 条 · 来源三通道自动建档
            </span>
          </div>
          <Space wrap>
            <Segmented
              value={viewMode}
              onChange={(v) => setViewMode(v as 'list' | 'kanban')}
              options={[
                { value: 'list', label: '列表' },
                { value: 'kanban', label: '看板' },
              ]}
            />
            <Button type="primary" onClick={() => setCreateOpen(true)}>新建需求</Button>
          </Space>
        </div>
        <div className="bq-list-panel-toolbar">
          <Input.Search
            allowClear
            placeholder="搜索标题"
            style={{ width: 220 }}
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            onSearch={(v) => {
              const nf = { ...filters, q: v.trim() || undefined };
              setFilters(nf);
              void loadFirst(nf);
            }}
          />
          <Select
            allowClear showSearch optionFilterProp="label"
            placeholder="责任人" style={{ width: 130 }} value={filters.assignee}
            onChange={(v) => {
              const nf = { ...filters, assignee: v };
              setFilters(nf);
              void loadFirst(nf);
            }}
            options={assigneeOptions}
          />
          <Select
            allowClear placeholder="运行态" style={{ width: 110 }} value={filters.runState}
            onChange={(v) => setFilters((f) => ({ ...f, runState: v }))}
            options={RUN_STATE_FILTERS}
          />
          <Select
            allowClear placeholder="优先级" style={{ width: 110 }} value={filters.priority}
            onChange={(v) => {
              const f = { ...filters, priority: v };
              setFilters(f);
              void loadFirst(f);
            }}
            options={Object.entries(PRIORITY_META).map(([k, m]) => ({ value: k, label: m.label }))}
          />
          <Input
            allowClear placeholder="团队 slug" style={{ width: 140 }}
            defaultValue={filters.team}
            onPressEnter={(e) => {
              const f = { ...filters, team: (e.target as HTMLInputElement).value.trim() || undefined };
              setFilters(f);
              void loadFirst(f);
            }}
          />
          <span className="bq-list-hint">来源三通道（事件源/工单/IM）自动建档；此处为手动通道与全局视图</span>
        </div>
        <div className="bq-list-panel-subhead">
          <Space wrap>
            {BOARD_STATUSES.map((st) => {
              const m = STATUS_META[st];
              const count = board?.counts?.[st] ?? 0;
              return (
                <Tag.CheckableTag
                  key={st}
                  checked={filters.status === st}
                  onChange={(checked) => {
                    const f = { ...filters, status: checked ? st : undefined };
                    setFilters(f);
                    void loadFirst(f);
                  }}
                >
                  {m.label} {count}
                </Tag.CheckableTag>
              );
            })}
          </Space>
        </div>
        <div className="bq-list-panel-body">
      {viewMode === 'list' ? (
        loadError && rows.length === 0 ? (
          <ErrorState title="需求列表加载失败" error={loadError} onRetry={() => void loadFirst(filters)} />
        ) : (
        <>
          {selected.length > 0 ? (
            <Space style={{ marginBottom: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--fn-text-secondary)' }}>已选 {selected.length} 项</span>
              <Popconfirm
                title={`强制删除选中的 ${selected.length} 条需求？`}
                description="将解除全部关联会话后删除；失败行保留选中。"
                okText="删除"
                okButtonProps={{ danger: true }}
                onConfirm={() => void doBatchDelete()}
              >
                <Button size="small" danger loading={batchDeleting}>批量删除</Button>
              </Popconfirm>
              <Button size="small" type="link" onClick={() => setSelected([])}>取消选择</Button>
            </Space>
          ) : null}
          <Table
            size="small" rowKey="requirement_id" loading={loading}
            columns={columns} dataSource={visibleRows} pagination={false} scroll={{ x: 1180 }}
            rowSelection={{ selectedRowKeys: selected, onChange: (keys) => setSelected(keys) }}
          />
          {next ? (
            <div style={{ textAlign: 'center', marginTop: 12 }}>
              <Button onClick={() => void loadMore()} loading={loading}>加载更多</Button>
            </div>
          ) : null}
        </>
        )
      ) : (
        <div className="kanban-board" aria-label="需求看板">
          {BOARD_STATUSES.map((st) => {
            const m = STATUS_META[st];
            const count = board?.counts?.[st] ?? 0;
            const cards = (kanban[st] ?? []).filter((r) => {
              if (!filters.runState) return true;
              if (filters.runState === 'none') return !r.run_state;
              return r.run_state === filters.runState;
            });
            return (
              <div key={st} className="kanban-col" data-status={st}>
                <div className="kanban-col-head">
                  <Tag color={m.color}>{m.label}</Tag>
                  <span className="kanban-col-count">{count}</span>
                </div>
                <div
                  className={`kanban-col-body${dragOver === st ? ' kanban-drop' : ''}`}
                  onDragOver={(e) => {
                    if (!dragRef.current || dragRef.current.status === st) return;
                    e.preventDefault();
                    if (dragOver !== st) setDragOver(st);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver('');
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    void onDropTo(st);
                  }}
                >
                  {cards.map((r) => (
                    <button
                      key={r.requirement_id}
                      type="button"
                      className="kanban-card"
                      data-priority={r.priority}
                      draggable
                      disabled={moving === r.requirement_id}
                      onDragStart={() => { dragRef.current = r; }}
                      onDragEnd={() => { dragRef.current = null; setDragOver(''); }}
                      onClick={() => openDetail(r)}
                    >
                      <div className="kanban-card-title">{r.title}</div>
                      <div className="kanban-card-meta">
                        <Tag color={PRIORITY_META[r.priority]?.color}>{PRIORITY_META[r.priority]?.label ?? r.priority}</Tag>
                        {r.run_state && RUN_STATE_META[r.run_state] ? (
                          <Tag color={RUN_STATE_META[r.run_state].color}>{RUN_STATE_META[r.run_state].label}</Tag>
                        ) : null}
                        {r.owner ? <span className="kanban-card-owner">{r.owner}</span> : null}
                      </div>
                    </button>
                  ))}
                  {!kanbanLoading && cards.length === 0 ? (
                    <EmptyState title="暂无需求" />
                  ) : null}
                  {kanbanLoading && cards.length === 0 ? (
                    <div className="kanban-empty">加载中…</div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
        </div>
      </div>
      <Modal
        title="新建需求"
        open={createOpen}
        onOk={() => void doCreate()}
        onCancel={() => setCreateOpen(false)}
        okText="创建"
        confirmLoading={creating}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="title" label="标题" rules={[{ required: true, message: '请输入标题' }, { max: 200 }]}>
            <Input placeholder="一句话描述需求（如：磁盘告警复盘）" maxLength={200} />
          </Form.Item>
          <Form.Item name="priority" label="优先级" initialValue="medium">
            <Select options={Object.entries(PRIORITY_META).map(([k, m]) => ({ value: k, label: m.label }))} />
          </Form.Item>
          <Form.Item name="chain_slug" label="工作流模板（可选）" extra="平台/本队/包声明链；选中后创建即自动派发一次 LOOP">
            <Select allowClear showSearch optionFilterProp="label" placeholder="不绑定（稍后从详情派发）" options={chainOptions} />
          </Form.Item>
          <Form.Item name="team_slug" label="团队（可选）" extra="须为本人所属团队；空=个人需求">
            <Input placeholder="team slug" />
          </Form.Item>
        </Form>
      </Modal>
      <Drawer size={520} open={!!detail} onClose={closeDetail} title={detail ? `需求 #${detail.requirement_id}` : ''}>
        {detail ? (
          <Space orientation="vertical" style={{ width: '100%' }} size={14}>
            <div>
              <b>{detail.title}</b>
              <div style={{ marginTop: 6 }}>
                <Tag color={STATUS_META[detail.status]?.color}>{STATUS_META[detail.status]?.label ?? detail.status}</Tag>
                <Tag color={PRIORITY_META[detail.priority]?.color}>{PRIORITY_META[detail.priority]?.label ?? detail.priority}</Tag>
                {detail.owner ? <Tag color="purple">负责人 {detail.owner}</Tag> : null}
                {detail.run_state ? <Tag color={RUN_STATE_META[detail.run_state]?.color}>{RUN_STATE_META[detail.run_state]?.label ?? detail.run_state}</Tag> : null}
                {detail.chain_slug ? <Tag color="geekblue">模板 {chainNameOf(detail.chain_slug)}</Tag> : null}
              </div>
            </div>
            <div style={{ fontSize: 12, color: 'var(--fn-text-tertiary)' }}>
              来源 {SOURCE_LABEL[detail.source_type] ?? detail.source_type} · 创建 {fmtDateTime(detail.created_at)} · 更新 {fmtDateTime(detail.updated_at)}
            </div>
            <div>
              <div style={{ marginBottom: 6 }}>关联会话（{detail.session_ids?.length ?? 0}）</div>
              {(detail.session_ids ?? []).map((sid) => {
                const w = watched[sid];
                return (
                  <div key={sid} className="req-linked-session">
                    <button
                      type="button"
                      className="req-linked-session-main"
                      title="打开会话"
                      onClick={() => openSession(sid)}
                    >
                      {w?.known ? (
                        <SessionStatusTag status={w.status} />
                      ) : (
                        <Tag>{w?.loading ? '加载中' : w?.error ? '状态不可用' : '状态未知'}</Tag>
                      )}
                      <span className="req-linked-session-title">{w?.title || w?.case_id || sid}</span>
                      {w?.expert_slug ? <span className="req-linked-session-meta">@{w.expert_slug}</span> : null}
                    </button>
                    <Button size="small" type="link" onClick={() => void doUnlink(sid)}>解除</Button>
                  </div>
                );
              })}
              <Space.Compact style={{ width: '100%', marginTop: 8 }}>
                <Input placeholder="会话 ID（关联/更换）" value={linkSID} onChange={(e) => setLinkSID(e.target.value)} />
                <Button type="primary" onClick={() => void doLink()}>关联</Button>
              </Space.Compact>
            </div>
            <Space wrap>
              {/* AI 澄清快捷入口（LoopForge issue-drawer /chat-clarify 对位，轻量形态）：
                  需求上下文预填进欢迎台输入条（composerDraftStore 单源），澄清对话走
                  既有会话管线（意图路由/专家选择/审批面全部继承），不在抽屉里再造第二套对话流。 */}
              <Button
                onClick={() => {
                  if (!detail) return;
                  const desc = detail.source_ref?.trim();
                  useComposerDraftStore.getState().setDraft(
                    `关于需求 #${detail.requirement_id}「${detail.title}」发起澄清${desc ? `（背景：${desc.slice(0, 120)}${desc.length > 120 ? '…' : ''}）` : ''}：`,
                    'quick',
                  );
                  openWelcome();
                  closeDetail();
                }}
              >
                AI 澄清
              </Button>
              <Button onClick={() => openEdit()}>编辑</Button>
              <Button
                onClick={() => {
                  dispatchForm.setFieldsValue({ chain_slug: detail.chain_slug, input: detail.title });
                  setDispatchOpen(true);
                }}
              >
                派发工作流
              </Button>
              {detail.status !== 'done' && detail.status !== 'cancelled' ? (
                <Button type="primary" onClick={() => void doDeliver(detail.requirement_id)}>交付判定</Button>
              ) : null}
              {detail.status !== 'done' && detail.status !== 'cancelled' && detail.status !== 'failed' ? (
                <Button danger onClick={() => confirmClose(detail)}>关闭需求</Button>
              ) : null}
              {detail.status === 'done' ? (
                <Button onClick={() => void doSetStatus(detail, 'in_progress', '需求已重新打开')}>重新打开</Button>
              ) : null}
              <Popconfirm title="强制删除（解除全部关联后删行）" onConfirm={() => void doDelete(detail.requirement_id)}>
                <Button danger>删除需求</Button>
              </Popconfirm>
            </Space>
          </Space>
        ) : null}
      </Drawer>
      <Modal
        title={detail ? `编辑需求 #${detail.requirement_id}` : '编辑需求'}
        open={editOpen}
        onOk={() => void doEdit()}
        onCancel={() => setEditOpen(false)}
        okText="保存"
        confirmLoading={editing}
        destroyOnHidden
      >
        <Form form={editForm} layout="vertical" preserve={false}>
          <Form.Item name="title" label="标题" rules={[{ required: true, message: '请输入标题' }, { max: 200 }]}>
            <Input placeholder="一句话描述需求" maxLength={200} />
          </Form.Item>
          <Form.Item name="priority" label="优先级">
            <Select options={Object.entries(PRIORITY_META).map(([k, m]) => ({ value: k, label: m.label }))} />
          </Form.Item>
          <Form.Item
            name="owner"
            label="负责人"
            extra="填用户名；留空=取消指派。状态仍由看板拖拽推进（done 仅经交付）。"
          >
            <Input placeholder="如 admin（留空=取消指派）" maxLength={64} />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        title={detail ? `派发工作流 · 需求 #${detail.requirement_id}` : '派发工作流'}
        open={dispatchOpen}
        onOk={() => void doDispatch()}
        onCancel={() => setDispatchOpen(false)}
        okText="确认派发"
        confirmLoading={dispatching}
        destroyOnHidden
      >
        <Form form={dispatchForm} layout="vertical" preserve={false}>
          <Form.Item name="chain_slug" label="工作流模板" rules={[{ required: true, message: '请选择工作流模板' }]}>
            <Select showSearch optionFilterProp="label" placeholder="选择模板" options={chainOptions} />
          </Form.Item>
          <Form.Item name="input" label="输入（可选）" extra="空=使用需求标题；作为 chain 会话的首轮输入">
            <Input placeholder="派发给工作流的上下文" maxLength={8000} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
