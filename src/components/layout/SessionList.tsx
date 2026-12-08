// 侧栏会话历史（ChatGPT 式）：内联过滤框 + 项目手风琴分组（置顶组 > 待审批组 > 项目组 > 未归属组）。
// 批次一百二十三起全视图单源常驻（撤「非会话页 RecentSessions 紧凑块」分叉）：
// 行点击统一走 assetNav.openSession——非会话页跳转到会话页并选中，会话页等价原 selectSession。
// ⌘K 归命令面板（CommandPalette，全局跳转），本框只过滤当前列表——职责分离不抢键。
// 0.23 项目手风琴（替换原时间分组 今天/昨天/7天内/更早）：项目清单来自 projectStore
// （侧栏与 composer 共用一份数据，一次拉取），列表**不按项目切片**——每个项目一组
// 一次展示全部会话；组内「显示更多」控制单组展示量（超页先折，点了才展开，选中会话
// 藏在页外时自动展开防深链丢行）。空项目组渲染占位（组头「+」可直接在此项目发起）。
// 置顶/待审批仍是跨项目组且更靠前：置顶=「我要盯的」，待审批=「平台要审的」，
// 都优先于「会话在哪个项目」；项目被删/不可见（project_id 对不上清单）的会话回落
// 「未归属」组——会话永不因分组失联而消失。
// 行内只留 标题+状态+主机；case_id / token / 成本收进整行悬浮 Tooltip。
// 分组头可折叠（localStorage 持久化）；过滤中强制全展开（搜不到被折叠组里的匹配会误判「无结果」）。
// 组头操作（仅项目组）：+ 在该项目新建会话（写 projectStore.activeId 并回欢迎台空态）、
// 编辑项目（ProjectEditModal；删除后父层 refresh 把解绑会话拉回列表）。
// 选中会话变化时 scrollIntoView 跟随（⌘K/深链/自动化回链打开的会话在列表里可见）；
// 切页返回恢复上次滚动位置；`/` 全局聚焦过滤框，Esc 清空/交焦。
// 置顶分组（批次六百三十九，ZCode TaskList pinnedTasks 对标）：行操作置顶/取消置顶，
// 置顶组永远在最顶（比待审批组更靠前）；localStorage 持久化=客户端偏好；
// 删除会话同步清表（死引用不脏渲染）；置顶组内保持「新→旧」排序。
import { App as AntApp, Alert, Badge, Button, Empty, Input, Modal, Popconfirm, Select, Tag, Tooltip, Typography } from 'antd';
import type { InputRef } from 'antd';
import {
  DeleteOutlined,
  DeploymentUnitOutlined,
  EditOutlined,
  ExclamationCircleFilled,
  PlusOutlined,
  PushpinFilled,
  PushpinOutlined,
  ReloadOutlined,
  RightOutlined,
  SearchOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useHotkeys } from '../../hooks/useHotkeys';
import { deleteSession, renameSession } from '../../api/sessions';
import { fmtRelative } from '../../utils/datetime';
import { errMsg } from '../../api/client';
import { useSessionStore } from '../../store/sessionStore';
import { useAuthStore } from '../../store/authStore';
import { useAssetNav } from '../../store/assetNavStore';
import { useProjectStore } from '../../store/projectStore';
import { ProjectEditModal } from './ProjectSpace';
import type { ProjectView, SessionSummaryView } from '../../types/api';
import { costLabel, formatTokens } from '../../utils/usage';
import { lsGetJSON, lsSetJSON } from '../../utils/localStorage';
import { isTerminalStatus } from '../../utils/sessionStatus';
import { SessionStatusTag } from '../shared/StatusTag';
import { BianqueEmpty } from '../shared/BianqueEmpty';
import { useExpertNames } from '../../hooks/useExpertNames';

type GroupKey = 'pinned' | 'approval' | 'unassigned' | `project:${string}`;

const LABELS: Record<'pinned' | 'approval' | 'unassigned', string> = {
  pinned: '置顶',
  approval: '待审批',
  unassigned: '未归属',
};

// 单组展示页大小：组内超过先折（「显示更多」展开），侧栏不被单一大项目刷屏。
const GROUP_PAGE = 6;

// 折叠分组持久化：只存组键数组（'pinned'/'approval'/'unassigned'/'project:<id>'），
// 读回只滤非字符串——项目改名/删除后旧键无害（不命中即视为展开）。
const COLLAPSED_KEY = 'bq.console.historyGroupsCollapsed';

function loadCollapsedGroups(): Set<GroupKey> {
  const arr = lsGetJSON(COLLAPSED_KEY);
  if (!Array.isArray(arr)) return new Set();
  return new Set(arr.filter((x): x is GroupKey => typeof x === 'string' && x.length > 0));
}

function saveCollapsedGroups(s: Set<GroupKey>): void {
  lsSetJSON(COLLAPSED_KEY, [...s]);
}

// 置顶会话持久化（批次六百三十九）：只存 session_id 数组（插入序=置顶组内展示序
// 的辅助键，组内仍以 updated_at 新→旧为准）；读回过滤非字符串（脏数据不炸列表）。
const PINNED_KEY = 'bq.console.pinnedSessions';

function loadPinnedIds(): string[] {
  const arr = lsGetJSON(PINNED_KEY);
  if (!Array.isArray(arr)) return [];
  return [...new Set(arr.filter((x): x is string => typeof x === 'string'))];
}

function savePinnedIds(ids: string[]): void {
  lsSetJSON(PINNED_KEY, ids);
}

// 会话列表滚动位置（切页返回恢复）。SPA 内组件随视图反复挂卸，模块级变量够用；
// 刷新后从 0 开始（恢复语义只覆盖「离开又回来」，不值得进 localStorage）。
let lastHistoryScrollTop = 0;

// 组渲染元数据：label=组头文案（项目组=项目名），project 非空=项目组（有组头操作/颜色点）。
interface GroupMeta {
  key: GroupKey;
  label: string;
  project?: ProjectView;
}

export function SessionHistory({ refresh }: { refresh: () => void }) {
  const nameOf = useExpertNames();
  const sessions = useSessionStore((s) => s.sessions);
  const listFailCount = useSessionStore((s) => s.listFailCount);
  // keyset 分页切片（批B3）：游标非空=还有续页；续拉动作单源在 store
  const sessionsNextCursor = useSessionStore((s) => s.sessionsNextCursor);
  const sessionsLoadingMore = useSessionStore((s) => s.sessionsLoadingMore);
  const loadMoreSessions = useSessionStore((s) => s.loadMoreSessions);
  // 匿名钳制引导（批673）：401 是语义性失败（无可看点）而非服务故障。
  const anonymous = useAuthStore((s) => s.role === 'anonymous');
  const setLoginOpen = useAuthStore((s) => s.setLoginOpen);
  const selectedId = useSessionStore((s) => s.selectedId);
  const openSession = useAssetNav((s) => s.openSession);
  const openWelcome = useAssetNav((s) => s.openWelcome);
  // 项目清单（0.23）：与 composer 共用 projectStore 单源；挂载即拉（store 内部去重）。
  const projectItems = useProjectStore((s) => s.items);
  const loadProjects = useProjectStore((s) => s.load);
  const refreshProjects = useProjectStore((s) => s.refresh);
  const setActiveProject = useProjectStore((s) => s.setActive);
  const [query, setQuery] = useState('');
  const inputRef = useRef<InputRef>(null);
  const { message } = AntApp.useApp();
  const [renameFor, setRenameFor] = useState<SessionSummaryView | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const clearSelected = useSessionStore((s) => s.clearSelected);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<GroupKey>>(loadCollapsedGroups);
  // 「显示更多」已展开组：内存态即可（刷新回默认折叠页大小，不进 localStorage）。
  const [expandedGroups, setExpandedGroups] = useState<Set<GroupKey>>(new Set());
  // 组头「编辑项目」弹窗目标（null=关）。删除项目后父层 refresh 把解绑会话拉回列表。
  const [editProject, setEditProject] = useState<ProjectView | null>(null);
  // 置顶会话（批次六百三十九）：本地持久化数组 + 行操作切换；删除会话同步清表。
  const [pinnedIds, setPinnedIds] = useState<string[]>(loadPinnedIds);
  const togglePin = (sid: string) =>
    setPinnedIds((prev) => {
      const next = prev.includes(sid) ? prev.filter((x) => x !== sid) : [...prev, sid];
      savePinnedIds(next);
      return next;
    });
  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const toggleGroup = (g: GroupKey) =>
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(g)) next.delete(g);
      else next.add(g);
      saveCollapsedGroups(next);
      return next;
    });
  const listRef = useRef<HTMLDivElement>(null);
  // 团队切片过滤（批次二百四十前端面）：客户端过滤当前可见列表——可见性服务端已收口
  // （creator OR 本队），这里只做团队维度聚焦；'__none__'=只看未挂团（私有）会话。
  const [teamFilter, setTeamFilter] = useState<string | null>(null);
  const teamOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of sessions) if (s.team_slug) set.add(s.team_slug);
    return [{ value: '__none__', label: '未挂团（私有）' }, ...[...set].map((t) => ({ value: t, label: `团队 ${t}` }))];
  }, [sessions]);
  // 每个选中会话只滚一次：数据未到（⌘K/深链比 10s 轮询先到）时保持 pending，
  // sessions 到货后补滚；此后轮询刷新不再反复把用户拽回选中行。
  const scrolledForRef = useRef<string | null>(null);

  useEffect(() => {
    if (!anonymous) void loadProjects();
  }, [anonymous, loadProjects]);

  useEffect(() => {
    if (!selectedId || scrolledForRef.current === selectedId) return;
    const el = listRef.current?.querySelector<HTMLElement>('[data-selected="true"]');
    if (!el) return;
    scrolledForRef.current = selectedId;
    el.scrollIntoView({ block: 'nearest' });
  }, [selectedId, sessions]);

  // 滚动位置恢复：挂载时置 pending，列表数据到货后一次性还原上次离开时的位置
  // （只在有历史位置时应用，避免把深链补滚后的位置重置回 0）。
  const restoreScrollRef = useRef(true);
  useEffect(() => {
    if (!restoreScrollRef.current || sessions.length === 0) return;
    restoreScrollRef.current = false;
    if (lastHistoryScrollTop > 0) listRef.current!.scrollTop = lastHistoryScrollTop;
  }, [sessions]);
  // 位置记录用 scroll 事件实时存——卸载 cleanup 跑在 DOM 摘除之后，彼时元素已脱离
  // 文档、scrollTop 恒读 0（ref 同样早已置 null），卸载时机读不到任何东西。
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const onSave = () => {
      lastHistoryScrollTop = el.scrollTop;
    };
    el.addEventListener('scroll', onSave, { passive: true });
    return () => el.removeEventListener('scroll', onSave);
  }, []);

  // `/` 全局聚焦过滤框（⌘K 归命令面板；输入类元素聚焦时不劫持字面 `/`）——经统一
  // 注册中心（批次二百九十九），skipInputs 缺省让位。
  useHotkeys({
    id: 'SessionList',
    keys: ['/'],
    desc: '聚焦会话过滤框',
    handler: (e: KeyboardEvent) => {
      e.preventDefault();
      inputRef.current?.focus();
    },
  });

  const projectMap = useMemo(() => new Map(projectItems.map((p) => [p.id, p])), [projectItems]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out = new Map<GroupKey, SessionSummaryView[]>();
    for (const s of sessions) {
      if (teamFilter === '__none__' && s.team_slug) continue;
      if (teamFilter && teamFilter !== '__none__' && s.team_slug !== teamFilter) continue;
      if (
        q &&
        !(s.title || '').toLowerCase().includes(q) &&
        !s.case_id.toLowerCase().includes(q) &&
        !(s.host || '').toLowerCase().includes(q) &&
        !(s.cluster || '').toLowerCase().includes(q)
      ) {
        continue;
      }
      // project_id 对不上项目清单（已删/不可见/清单未到）→ 回落未归属：会话不消失。
      const pid = s.project_id && projectMap.has(s.project_id) ? s.project_id : '';
      const key: GroupKey = pinnedSet.has(s.session_id)
        ? 'pinned'
        : s.status === 'waiting_approval'
          ? 'approval'
          : pid
            ? (`project:${pid}` as GroupKey)
            : 'unassigned';
      const arr = out.get(key);
      if (arr) arr.push(s);
      else out.set(key, [s]);
    }
    for (const arr of out.values()) {
      arr.sort((a, b) => (Date.parse(b.updated_at ?? '') || 0) - (Date.parse(a.updated_at ?? '') || 0));
    }
    return out;
  }, [sessions, query, teamFilter, pinnedSet, projectMap]);

  const matched = [...groups.values()].reduce((n, arr) => n + arr.length, 0);
  // 过滤中强制全展开：折叠组里藏着匹配项会误判「没有匹配」
  const searching = query.trim().length > 0;

  // 组序：置顶 > 待审批 > 项目组（projectStore 清单序=更新新→旧）> 未归属。
  // 置顶/待审批/未归属只在有会话时出现；项目组常驻（空组出占位），搜索时隐藏空组。
  const groupOrder = useMemo<GroupMeta[]>(() => {
    const list: GroupMeta[] = [];
    if (groups.get('pinned')?.length) list.push({ key: 'pinned', label: LABELS.pinned });
    if (groups.get('approval')?.length) list.push({ key: 'approval', label: LABELS.approval });
    for (const p of projectItems) {
      const key = `project:${p.id}` as GroupKey;
      if (searching && !groups.get(key)?.length) continue;
      list.push({ key, label: p.name, project: p });
    }
    if (groups.get('unassigned')?.length) list.push({ key: 'unassigned', label: LABELS.unassigned });
    return list;
  }, [groups, projectItems, searching]);

  const doRename = () => {
    if (!renameFor) return;
    const title = renameTitle.trim();
    if (!title) return;
    void renameSession(renameFor.session_id, title)
      .then(() => {
        setRenameFor(null);
        refresh();
        message.success('已重命名');
      })
      .catch((e) => message.error(errMsg(e, '重命名失败')));
  };

  const doDelete = (row: SessionSummaryView) => {
    void deleteSession(row.session_id)
      .then(() => {
        if (row.session_id === selectedId) clearSelected();
        togglePin(row.session_id); // 幂等：已在置顶表才移除，顺带同步持久化（死引用不脏列表）
        refresh();
        message.success('已删除');
      })
      .catch((e) => message.error(errMsg(e, '删除失败（仅终态会话可删）')));
  };

  const renderRow = (s: SessionSummaryView) => (
    <div
      key={s.session_id}
      className={`history-item fade-up${s.session_id === selectedId ? ' active' : ''}`}
      data-selected={s.session_id === selectedId || undefined}
      onClick={() => openSession(s.session_id)}
      tabIndex={0}
      onKeyDown={(e) => {
        // 键盘可达：行是 div 无原生激活语义，Enter/Space 等价点击
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openSession(s.session_id);
        }
      }}
    >
      <Tooltip
        title={
          <span className="mono" style={{ fontSize: 11 }}>
            case_id {s.case_id}
            {s.llm_calls > 0 &&
              ` · ${formatTokens(s.prompt_tokens + s.completion_tokens)} tok${
                costLabel(s.cost_usd, s.cost_status) ? ` · ${costLabel(s.cost_usd, s.cost_status)}` : ''
              }`}
          </span>
        }
      >
        <div style={{ width: '100%' }}>
          <div
            style={{
              fontSize: 13, overflow: 'hidden', display: 'flex', alignItems: 'center',
            }}
          >
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {s.status === 'running' && <span className="history-run-dot" aria-label="运行中" />}
              {(s.status === 'failed' || s.status === 'timed_out') && (
                <ExclamationCircleFilled className="history-fail-dot" aria-label="失败" />
              )}
              {s.status === 'waiting_approval' && <Badge color="gold" style={{ marginRight: 6 }} />}
              {/* 未读蓝点（批六四八）：终态落定后没打开过（报告等回看）。
                  打开即由 applyDetail 落游标+刷列表消点。 */}
              {s.unread && <Badge color="blue" style={{ marginRight: 6 }} />}
              {s.title || s.case_id}
            </span>
            <span className="history-item-actions">
              <Button
                type="text"
                size="small"
                icon={pinnedSet.has(s.session_id) ? <PushpinFilled /> : <PushpinOutlined />}
                onClick={(e) => {
                  e.stopPropagation();
                  togglePin(s.session_id);
                }}
                aria-label={pinnedSet.has(s.session_id) ? '取消置顶' : '置顶会话'}
              />
              <Button
                type="text"
                size="small"
                icon={<EditOutlined />}
                onClick={(e) => {
                  e.stopPropagation();
                  setRenameFor(s);
                  setRenameTitle(s.title || '');
                }}
                aria-label="重命名会话"
              />
              <Popconfirm
                title="删除该会话？"
                description="级联清事件/环节/审批，不可恢复（仅终态可删）"
                okText="删除"
                cancelText="取消"
                onConfirm={(e) => {
                  e?.stopPropagation();
                  doDelete(s);
                }}
                onCancel={(e) => e?.stopPropagation()}
              >
                <Button
                  type="text"
                  size="small"
                  danger
                  icon={<DeleteOutlined />}
                  onClick={(e) => e.stopPropagation()}
                  aria-label="删除会话"
                />
              </Popconfirm>
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <SessionStatusTag status={s.status} />
            {s.team_slug && (
              <Tag
                icon={<TeamOutlined />}
                color="purple"
                style={{ marginRight: 0, fontSize: 11, lineHeight: '16px', padding: '0 6px' }}
              >
                {s.team_slug}
              </Tag>
            )}
            {s.cluster ? (
              <Tag
                icon={<DeploymentUnitOutlined />}
                color="geekblue"
                style={{ marginRight: 0, fontSize: 11, lineHeight: '16px', padding: '0 6px' }}
              >
                K8s·{s.cluster}
              </Tag>
            ) : s.target_pending && !isTerminalStatus(s.status) ? (
              // 终端态隐徽标（批次二百六十一显示契约，同 SessionHeader 口径）。
              <Typography.Text style={{ fontSize: 11, color: 'var(--fn-color-warning-text)', whiteSpace: 'nowrap' }}>
                目标待确认
              </Typography.Text>
            ) : s.expert_slug ? (
              // 专家名优先（批六四四，用户指认：localhost 是连接地址不合
              // 「谁在处理」的身份语义）——翻译成专家中文名（与头部专家徽标
              // 同源 fallback）；远程目标主机收进 tooltip 不丢事实。
              <Tooltip title={`处理本会话的专家 · 目标主机 ${s.host || '本机'}`}>
                <Typography.Text
                  style={{ fontSize: 11, color: 'var(--fn-color-warning-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                >
                  {nameOf(s.expert_slug)}
                </Typography.Text>
              </Tooltip>
            ) : s.host && s.host !== 'localhost' ? (
              <Typography.Text
                className="mono"
                style={{ fontSize: 11, color: 'var(--fn-color-warning-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
              >
                {s.host}
              </Typography.Text>
            ) : null}
            {/* 相对时间（批次623）：状态/主机之外补「多久前活动」——
                分组只到项目粒度，同组内多会话时看不清新旧。 */}
            <span style={{ marginLeft: 'auto', flexShrink: 0, fontSize: 11, color: 'var(--text-quaternary)' }}>
              {fmtRelative(s.updated_at)}
            </span>
          </div>
        </div>
      </Tooltip>
    </div>
  );

  return (
    <>
      <div className="side-history-head">
        <Input
          ref={inputRef}
          size="small"
          allowClear
          placeholder="过滤当前列表（/ 聚焦 · Esc 清空）"
          prefix={<SearchOutlined style={{ color: 'var(--text-secondary)' }} />}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Esc：有值先清（回到全列表），无值则交出焦点
            if (e.key === 'Escape') {
              if (query) setQuery('');
              else inputRef.current?.blur();
            }
          }}
        />
        <Tooltip title="按团队过滤（含「未挂团」=只看私有会话）">
          <Select
            size="small"
            allowClear
            style={{ width: 92 }}
            placeholder="团队"
            value={teamFilter}
            onChange={(v) => setTeamFilter(v ?? null)}
            options={teamOptions}
            optionFilterProp="label"
          />
        </Tooltip>
        <Tooltip title="刷新会话列表与项目分组">
          <Button
            type="text"
            size="small"
            icon={<ReloadOutlined />}
            onClick={() => {
              refresh();
              void refreshProjects();
            }}
            aria-label="刷新会话列表"
          />
        </Tooltip>
      </div>
      <div className="side-history-list" ref={listRef}>
        {sessions.length === 0 ? (
          listFailCount > 0 ? (
            // 降级空态（批次三百二十六）：轮询连续失败时「暂无会话」是谎言——
            // 生产主机高载实弹：请求超时被静默吞，用户误判平台无数据。显形失败+手动重试。
            // 匿名态特判（批673）：匿名 401 是**钳制语义**（列表按 creator 过滤，匿名
            // 无可看点），报「服务可能高载」是误导——引导登录而非等待重试。
            anonymous ? (
              <div style={{ padding: '20px 12px', textAlign: 'center' }}>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  提问与管理功能需登录后使用
                </Typography.Text>
                <div style={{ marginTop: 8 }}>
                  <Button size="small" type="primary" onClick={() => setLoginOpen(true)}>
                    点此登录
                  </Button>
                </div>
              </div>
            ) : (
            <div style={{ padding: '20px 12px', textAlign: 'center' }}>
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 8, textAlign: 'left' }}
                message={`会话列表加载失败（连续 ${listFailCount} 次）`}
                description="服务可能高载或网络不稳，后台仍在自动重试。"
              />
              <Button size="small" icon={<ReloadOutlined />} onClick={refresh}>
                立即重试
              </Button>
            </div>
            )
          ) : (
            // 品牌空态（批次一百六十九）：与欢迎台/审批中心同源葫芦标，撤 antd 默认插图。
            // 形态修（批次三百二十七，生产实机截图定案两缺陷）：①SVG 与文案 inline
            // 同行——窄侧栏里文案被挤到葫芦右侧折行错位；②空态浮在高容器顶部、下方
            // 大片死白。flex 纵列居中一并治：flex item 块化消同行，minHeight 100% 吃满
            // 滚动容器剩余高垂直居中（内容超高时照常撑开滚动，不裁）。
            <div
              style={{
                minHeight: '100%',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                padding: '20px 16px',
                textAlign: 'center',
              }}
            >
              <BianqueEmpty />
              <Typography.Text type="secondary" style={{ fontSize: 12, lineHeight: 1.7, maxWidth: 220 }}>
                暂无会话：点上方「新会话」发起第一次对话
              </Typography.Text>
            </div>
          )
        ) : (
          <>
            {groupOrder.map(({ key, label, project }) => {
              const arr = groups.get(key) ?? [];
              const isCollapsed = !searching && collapsedGroups.has(key);
              // 折叠组里藏着当前选中会话：组头亮提示点，选中不因折叠「失踪」
              const hasSelectedInside = isCollapsed && arr.some((s) => s.session_id === selectedId);
              // 单组页大小：超页先折；搜索强制全显；选中会话藏在页外时本组自动全显
              // （深链/⌘K 打开的会话不能因为「显示更多」而查无此行）。
              const expanded = searching || expandedGroups.has(key) || arr.findIndex((s) => s.session_id === selectedId) >= GROUP_PAGE;
              const shown = expanded ? arr : arr.slice(0, GROUP_PAGE);
              const hidden = arr.length - shown.length;
              return (
                <div key={key}>
                  <div className="history-group-head">
                    <button
                      type="button"
                      className={`history-group-toggle${isCollapsed ? ' collapsed' : ''}`}
                      onClick={() => toggleGroup(key)}
                      aria-expanded={!isCollapsed}
                      aria-label={`${isCollapsed ? '展开' : '折叠'}${label}分组（${arr.length} 个会话${
                        hasSelectedInside ? '，含选中会话' : ''
                      }）`}
                    >
                      <RightOutlined className="history-group-caret" />
                      {project && (
                        // 项目颜色点（0.23）：色值取项目 color（空=CSS 缺省色）
                        <span
                          className="history-group-project-dot"
                          style={project.color ? { background: project.color } : undefined}
                          aria-hidden="true"
                        />
                      )}
                      <span className="history-group-label">{label}</span>
                      {hasSelectedInside && <span className="history-group-dot" aria-hidden="true" />}
                      <span className="history-group-count">{arr.length}</span>
                    </button>
                    {project && (
                      // 组头操作（仅项目组）：+ 在该项目新建会话（写 activeId 回欢迎台）、
                      // 编辑项目（改名/颜色/删除）。stopPropagation 防触发折叠。
                      <span className="history-group-actions">
                        <Tooltip title={`在「${project.name}」新建会话`}>
                          <Button
                            type="text"
                            size="small"
                            icon={<PlusOutlined />}
                            aria-label={`在「${project.name}」新建会话`}
                            onClick={() => {
                              setActiveProject(project.id);
                              openWelcome();
                            }}
                          />
                        </Tooltip>
                        <Tooltip title="项目设置（名称/颜色/删除）">
                          <Button
                            type="text"
                            size="small"
                            icon={<EditOutlined />}
                            aria-label={`编辑项目「${project.name}」`}
                            onClick={() => setEditProject(project)}
                          />
                        </Tooltip>
                      </span>
                    )}
                  </div>
                  {!isCollapsed && (
                    <>
                      {arr.length === 0 && (
                        // 空项目组占位（0.23）：项目常驻侧栏，没会话也给出处与出口。
                        <div className="history-group-empty">暂无会话 · 点组头「+」在此项目发起</div>
                      )}
                      {shown.map(renderRow)}
                      {hidden > 0 && (
                        <div className="history-group-more">
                          <Button
                            type="text"
                            size="small"
                            aria-label={`显示更多「${label}」会话（剩余 ${hidden} 个）`}
                            onClick={() =>
                              setExpandedGroups((prev) => {
                                const next = new Set(prev);
                                next.add(key);
                                return next;
                              })
                            }
                          >
                            显示更多（剩余 {hidden} 个）
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
            {matched === 0 && <Empty description={`没有匹配「${query.trim()}」的会话`} imageStyle={{ height: 40 }} />}
          </>
        )}
        {/* 加载更多（批B3 keyset 分页）：显隐唯一判据=游标非空（M-3 纪律：team/可见性
            过滤下「items:[] + 非空游标」是合法形态，禁止按列表长度判显隐），故挂在
            空态/降级态分支之外；已尽（游标空串）连按钮一起收掉。 */}
        {sessionsNextCursor !== '' && (
          <div style={{ padding: '6px 12px 10px', textAlign: 'center' }}>
            <Button
              size="small"
              type="text"
              block
              loading={sessionsLoadingMore}
              disabled={sessionsLoadingMore}
              onClick={() => void loadMoreSessions()}
            >
              加载更多会话
            </Button>
          </div>
        )}
      </div>
      <Modal
        title="重命名会话"
        open={!!renameFor}
        onOk={doRename}
        onCancel={() => setRenameFor(null)}
        okText="保存"
        cancelText="取消"
        destroyOnClose
      >
        <Input
          value={renameTitle}
          onChange={(e) => setRenameTitle(e.target.value)}
          placeholder="会话标题（≤120 字）"
          maxLength={120}
          onPressEnter={doRename}
        />
      </Modal>
      {/* 项目设置弹窗（组头「编辑项目」入口）：删除解绑会话后父层 refresh 拉回列表。 */}
      <ProjectEditModal
        open={editProject !== null}
        project={editProject}
        onClose={() => setEditProject(null)}
        onDeleted={() => refresh()}
      />
    </>
  );
}
