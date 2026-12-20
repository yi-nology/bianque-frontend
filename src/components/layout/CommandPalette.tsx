// ⌘K 命令面板（批次三十七，对标 ZCode CommandCenterDialog；批六四八段式重构——
// ZCode quickpick 空查询分区直列/每段限量+「更多」展开两形态的裁剪版）：一个输入框
// 统一「页面命令 + 会话跳转」两类搜索——scope 前缀（> 命令 / # 会话）与下方胶囊 tab
// 双通道，多词 AND 匹配命中高亮，空查询显示搜索历史 chips（localStorage 持久化）。
// 空查询=「导航 / 操作 / 最近会话」三分区（导航段限量+更多展开；ZCode 空查询直列惯例：
// 打开即可浏览，无需先输入）；↑↓ 选择、Enter 执行、Esc 关闭。侧栏内联搜索保留为
// 「当前列表过滤」，本面板承担「全局跳转」。
import { Badge, Modal, Segmented, Tag, Typography } from 'antd';
import {
  ApartmentOutlined,
  AppstoreOutlined,
  BellOutlined,
  BookOutlined,
  ClockCircleOutlined,
  CloudServerOutlined,
  KeyOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  SettingOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useHotkeys } from '../../hooks/useHotkeys';
import { useAssetNav } from '../../store/assetNavStore';
import type { AssetView } from '../../store/assetNavStore';
import { useSessionStore } from '../../store/sessionStore';
import { listRequirements } from '../../api/requirements';
import { listChains } from '../../api/chains';
import { listAutomations } from '../../api/automations';
import { FileDoneOutlined, ScheduleOutlined } from '@ant-design/icons';
import type { SessionSummaryView } from '../../types/api';
import { lsGetJSON, lsRemove, lsSetJSON } from '../../utils/localStorage';
import { isTerminalStatus } from '../../utils/sessionStatus';
import { sessionStatusPlain } from '../shared/StatusTag';

const HISTORY_KEY = 'bianque:cmdk-history';
const HISTORY_MAX = 12;

type Scope = 'all' | 'commands' | 'sessions';

// 段 id（批六四八段式）：导航=页面跳转、操作=即时动作；会话独立段（含最近会话）。
type SectionId = 'nav' | 'action' | 'data' | 'sessions';
const SECTION_LABELS: Record<SectionId, string> = { nav: '导航', action: '操作', data: '数据', sessions: '会话' };
// 每段限量（ZCode COMMAND_CENTER_SECTION_LIMIT=3 同款形态）：空查询分区直列只显 3 条，
// 「更多」行展开全量；有查询词时不限量（搜索语义下藏结果=伤害）。
const SECTION_LIMIT = 3;

interface Cmd {
  id: string;
  title: string;
  keywords: string;
  icon: React.ReactNode;
  section: SectionId;
  run: () => void;
}

// 多词 AND 命中高亮：小写化、逐词定位、区间合并后 <mark> 渲染（对标 ZCode
// HighlightedMatchText——约 40 行零依赖，供面板任何行复用）。
function HighlightText({ text, query }: { text: string; query: string }) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return <>{text}</>;
  const lower = text.toLowerCase();
  const ranges: Array<[number, number]> = [];
  for (const w of words) {
    let i = lower.indexOf(w);
    while (i >= 0) {
      ranges.push([i, i + w.length]);
      i = lower.indexOf(w, i + w.length);
    }
  }
  if (!ranges.length) return <>{text}</>;
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r] as [number, number]);
  }
  const out: React.ReactNode[] = [];
  let pos = 0;
  merged.forEach(([a, b], i) => {
    if (a > pos) out.push(text.slice(pos, a));
    out.push(
      <mark key={i} style={{ background: 'rgba(250, 173, 20, 0.35)', color: 'inherit', borderRadius: 2, padding: '0 1px' }}>
        {text.slice(a, b)}
      </mark>,
    );
    pos = b;
  });
  if (pos < text.length) out.push(text.slice(pos));
  return <>{out}</>;
}

function readHistory(): string[] {
  const arr = lsGetJSON(HISTORY_KEY);
  if (!Array.isArray(arr)) return [];
  return arr.filter((x): x is string => typeof x === 'string').slice(0, HISTORY_MAX);
}

function pushHistory(text: string): string[] {
  const next = [text, ...readHistory().filter((t) => t !== text)].slice(0, HISTORY_MAX);
  lsSetJSON(HISTORY_KEY, next);
  return next;
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [history, setHistory] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const navigate = useAssetNav((s) => s.navigate);
  const sessions = useSessionStore((s) => s.sessions);
  const openSession = useAssetNav((s) => s.openSession);
  const openWelcome = useAssetNav((s) => s.openWelcome);
  const listRef = useRef<HTMLDivElement>(null);

  // ⌘K / Ctrl+K 全局唤起（唯一绑定：侧栏内联搜索不再抢该键）——经统一注册中心
  //（批次二百九十九）：skipInputs=false（输入框聚焦时也唤起——面板本身要能搜）。
  useHotkeys({
    id: 'CommandPalette',
    keys: ['mod+k'],
    desc: '打开命令面板',
    skipInputs: false,
    handler: (e: KeyboardEvent) => {
      e.preventDefault();
      setQuery('');
      setActive(0);
      setHistory(readHistory());
      setExpanded(new Set()); // 展开态不跨开合残留（ZCode 每次 open 重置 expandedSections 同款）
      setOpen((v) => !v);
    },
  });

  const close = () => setOpen(false);

  // 数据实体检索（LoopForge commandCatalog 对齐）：面板打开时拉一次轻列表
  // （需求 open/in_progress + 工作流 + 定时任务），搜索词命中行直达深链/列表。
  // 静默失败=隐藏该段（检索面是加速器不是依赖，取数失败不弹错误打扰）。
  const [dataCmds, setDataCmds] = useState<Cmd[]>([]);
  useEffect(() => {
    if (!open) return;
    let dead = false;
    void (async () => {
      const [reqs, chains, autos] = await Promise.allSettled([
        listRequirements({ status: 'open,in_progress', limit: 50 }),
        listChains(),
        listAutomations(),
      ]);
      if (dead) return;
      const cmds: Cmd[] = [];
      if (reqs.status === 'fulfilled') {
        for (const r of reqs.value.items) {
          cmds.push({
            id: `data:req:${r.requirement_id}`,
            title: r.title,
            keywords: `requirement 需求 ${r.status}`,
            icon: <FileDoneOutlined />,
            section: 'data',
            run: () => {
              window.location.hash = `#/requirements/${r.requirement_id}`;
              close();
            },
          });
        }
      }
      if (chains.status === 'fulfilled') {
        for (const c of chains.value.chains) {
          cmds.push({
            id: `data:chain:${c.id}`,
            title: c.name,
            keywords: 'workflow 工作流 chain 链 编排',
            icon: <ApartmentOutlined />,
            section: 'data',
            run: () => {
              navigate('workflows');
              close();
            },
          });
        }
      }
      if (autos.status === 'fulfilled') {
        for (const a of autos.value.automations) {
          cmds.push({
            id: `data:auto:${a.id}`,
            title: a.title,
            keywords: 'schedule 定时任务 automation 自动化 cron',
            icon: <ClockCircleOutlined />,
            section: 'data',
            run: () => {
              navigate('schedules');
              close();
            },
          });
        }
      }
      setDataCmds(cmds);
    })();
    return () => {
      dead = true;
    };
  }, [open, navigate]);

  const commands: Cmd[] = useMemo(() => {
    const nav = (v: AssetView, title: string, icon: React.ReactNode, keywords = ''): Cmd => ({
      id: `nav:${v}`,
      title,
      keywords,
      icon,
      section: 'nav',
      run: () => {
        navigate(v);
        close();
      },
    });
    return [
      nav('overview', '打开总览', <AppstoreOutlined />, 'overview 仪表盘 行动台'),
      nav('sessions', '打开会话列表', <TeamOutlined />, 'sessions 会话'),
      nav('approvals', '打开审批中心', <BellOutlined />, 'approvals 审批 批准'),
      nav('experts', '打开专家名册', <TeamOutlined />, 'experts 专家'),
      nav('skills', '打开技能库', <BookOutlined />, 'skills 技能'),
      nav('workflows', '打开工作流', <ApartmentOutlined />, 'workflow 工作流 链 chain 编排'),
      nav('schedules', '打开定时任务', <ClockCircleOutlined />, 'schedules 定时任务 调度 cron 自动化 排期'),
      nav('plugins', '打开插件', <CloudServerOutlined />, 'plugins 插件 领域包'),
      nav('mcp', '打开 MCP 服务', <KeyOutlined />, 'mcp 工具'),
      nav('credentials', '打开凭证', <KeyOutlined />, 'credentials 凭证 密钥'),
      nav('knowledge', '打开知识库', <BookOutlined />, 'knowledge 知识 案例'),
      nav('settings', '打开设置', <SettingOutlined />, 'settings 设置 配置'),
      {
        id: 'action:create',
        title: '新会话',
        keywords: 'create new 新建 创建 会话 诊断 对话',
        icon: <PlusOutlined />,
        section: 'action',
        run: () => {
          openWelcome(); // 回欢迎台空态直发（二百一十三，与侧栏「新会话」同语义）
          close();
        },
      },
      {
        id: 'action:refresh',
        title: '刷新会话列表',
        keywords: 'refresh 刷新 重载',
        icon: <ReloadOutlined />,
        section: 'action',
        run: () => {
          useSessionStore.getState().refreshSessions();
          close();
        },
      },
    ];
  }, [navigate, openWelcome]);

  // scope 解析：> 强制命令、# 强制会话（前缀优先于 tab，tab 跟随显示）
  const raw = query.trimStart();
  const prefixScope: Scope | null = raw.startsWith('>') ? 'commands' : raw.startsWith('#') ? 'sessions' : null;
  const effectiveText = prefixScope ? raw.slice(1).trimStart() : raw;
  const scope: Scope = prefixScope ?? 'all';

  const words = effectiveText.toLowerCase().split(/\s+/).filter(Boolean);
  // 空查询（all/commands scope）直列全部命令——⌘K 惯例：打开即可浏览无需先输入；
  // 会话仍需搜索词（侧栏已有常驻列表，空查询灌 40 条会话是噪声）。
  const hitCmds = scope === 'sessions'
    ? []
    : [...commands, ...dataCmds].filter((c) => {
        // 数据段只在有搜索词时参战（空查询灌 50+ 条数据实体是噪声；LoopForge 同款：
        // commandCatalog 命中随查询出现）
        if (c.section === 'data' && !words.length) return false;
        if (!words.length) return true;
        const hay = `${c.title} ${c.keywords}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      });
  const hitSessions: SessionSummaryView[] =
    scope === 'commands' || (!words.length && scope === 'all')
      ? []
      : sessions.filter((s) => {
          if (!words.length) return true;
          // 检索 hay 与徽标显示同契约（批次二百六十一）：终端态不挂徽标也不可被该词检索。
          const pending = s.target_pending && !isTerminalStatus(s.status);
          const hay = `${s.title || ''} ${s.case_id} ${s.host ?? ''} ${pending ? '目标待确认' : ''}`.toLowerCase();
          return words.every((w) => hay.includes(w));
        });

  // 行模型统一为「带段标题的扁平序列」（键盘 active 索引跨段连续）：
  //   空查询（all）：[导航(限量+更多) / 操作 / 最近会话(≤8)]；搜索：[命令 / 会话]。
  // 段标题行不占 active 索引，仅视觉分隔。
  const recentSessions = useMemo(
    () => [...sessions].sort((a, b) => (Date.parse(b.updated_at ?? '') || 0) - (Date.parse(a.updated_at ?? '') || 0)).slice(0, 8),
    [sessions],
  );

  type Row = { key: string; node: React.ReactNode; run: () => void };
  type RenderedSection = { label: string; rows: Row[]; limited: boolean; total: number; sectionId: string };
  const sections: RenderedSection[] = (() => {
    const out: RenderedSection[] = [];
    if (scope !== 'sessions') {
      for (const id of ['nav', 'action', 'data'] as SectionId[]) {
        const items = hitCmds.filter((c) => c.section === id);
        if (!items.length) continue;
        const isEmptyQuery = !words.length;
        const limited = isEmptyQuery && items.length > SECTION_LIMIT;
        out.push({
          label: SECTION_LABELS[id],
          sectionId: id,
          limited,
          total: items.length,
          rows: (limited && !expanded.has(id) ? items.slice(0, SECTION_LIMIT) : items).map((c) => ({
            key: c.id,
            node: (
              <>
                <span style={{ marginRight: 8, color: 'var(--text-secondary)' }}>{c.icon}</span>
                <span style={{ flex: 1 }}>
                  <HighlightText text={c.title} query={effectiveText} />
                </span>
                <Tag style={{ marginRight: 0 }}>命令</Tag>
              </>
            ),
            run: c.run,
          })),
        });
      }
    }
    if (scope !== 'commands') {
      const list = words.length ? hitSessions.slice(0, 40) : recentSessions;
      if (list.length) {
        out.push({
          label: SECTION_LABELS.sessions,
          sectionId: 'sessions',
          limited: false,
          total: list.length,
          rows: list.map((s) => ({
            key: `s:${s.session_id}`,
            node: (
              <>
                <SearchOutlined style={{ marginRight: 8, color: 'var(--text-secondary)' }} />
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {s.unread && <Badge color="blue" style={{ marginRight: 6 }} />}
                  <HighlightText text={s.title || s.case_id} query={effectiveText} />
                  <Typography.Text type="secondary" style={{ fontSize: 11, marginLeft: 8 }}>
                    {/* 批次四百四十七：状态走人话词表（此前直出英文枚举，运维要自己翻译） */}
                    {sessionStatusPlain(s.status, s.status)}
                  </Typography.Text>
                </span>
                <Tag style={{ marginRight: 0 }}>会话</Tag>
              </>
            ),
            run: () => {
              openSession(s.session_id); // 会话选择进 URL（批次二百追加二）
              close();
            },
          })),
        });
      }
    }
    return out;
  })();

  const rows: Row[] = sections.flatMap((sec) => sec.rows);
  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    const el = listRef.current?.querySelector('[data-active="true"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const commit = (row: (typeof rows)[number]) => {
    if (effectiveText.trim()) setHistory(pushHistory(effectiveText.trim()));
    row.run();
  };

  const onInputKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, rows.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const row = rows[active];
      if (row) commit(row);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={close}
      footer={null}
      width={560}
      styles={{ body: { padding: 12 } }}
      title={<span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>命令面板</span>}
      destroyOnHidden
    >
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onInputKeyDown}
        placeholder="搜索命令与会话…"
        style={{
          width: '100%',
          boxSizing: 'border-box',
          padding: '8px 10px',
          fontSize: 14,
          borderRadius: 8,
          border: '1px solid var(--fn-border-primary)',
          outline: 'none',
          background: 'var(--fn-bg-container)',
          color: 'var(--fn-text-primary)',
        }}
      />
      <div style={{ margin: '8px 0' }}>
        <Segmented
          size="small"
          value={prefixScope ?? scope}
          onChange={(v) => {
            // tab 点击 = 换前缀（前缀是唯一真源，输入框内容同步改写）
            const v2 = v as Scope;
            const base = effectiveText;
            if (v2 === 'commands') setQuery(`> ${base}`);
            else if (v2 === 'sessions') setQuery(`# ${base}`);
            else setQuery(base);
          }}
          options={[
            { label: '全部', value: 'all' },
            { label: '命令', value: 'commands' },
            { label: '会话', value: 'sessions' },
          ]}
        />
      </div>
      {!query.trim() && history.length > 0 && (
        <div style={{ marginBottom: 8, display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>
            最近：
          </Typography.Text>
          {history.slice(0, 6).map((h) => (
            <Tag
              key={h}
              style={{ cursor: 'pointer', marginInlineEnd: 0 }}
              onClick={() => setQuery(h)}
            >
              {h}
            </Tag>
          ))}
          <Typography.Link
            style={{ fontSize: 11 }}
            onClick={() => {
              lsRemove(HISTORY_KEY);
              setHistory([]);
            }}
          >
            清空
          </Typography.Link>
        </div>
      )}
      <div ref={listRef} style={{ maxHeight: 360, overflowY: 'auto' }}>
        {rows.length === 0 ? (
          <Typography.Text type="secondary" style={{ display: 'block', textAlign: 'center', padding: 24 }}>
            {words.length ? '没有匹配结果' : '输入以搜索会话'}
          </Typography.Text>
        ) : (
          sections.map((sec) => (
            <div key={sec.sectionId}>
              {/* 段标题（ZCode section label 形态）：不占键盘索引，仅视觉分隔 */}
              <div style={{ padding: '6px 10px 2px', fontSize: 11, color: 'var(--text-secondary)', fontWeight: 600 }}>
                {sec.label}
              </div>
              {sec.rows.map((row) => {
                const i = rows.indexOf(row);
                return (
                  <div
                    key={row.key}
                    data-active={i === active}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => commit(row)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '7px 10px',
                      borderRadius: 8,
                      cursor: 'pointer',
                      fontSize: 13,
                      background: i === active ? 'var(--ant-color-fill-tertiary, rgba(0,0,0,0.04))' : undefined,
                    }}
                  >
                    {row.node}
                  </div>
                );
              })}
              {/* 「更多」行（ZCode renderMoreRow 形态）：仅空查询限量段出现，点击展开全量 */}
              {sec.limited && !expanded.has(sec.sectionId) && (
                <div
                  onClick={() => setExpanded((cur) => new Set(cur).add(sec.sectionId))}
                  style={{ padding: '5px 10px 7px', fontSize: 12, color: 'var(--text-secondary)', cursor: 'pointer' }}
                >
                  更多（{sec.total - SECTION_LIMIT}）
                </div>
              )}
            </div>
          ))
        )}
      </div>
      {/* 快捷键行（批次一百六十九）：scope 前缀语法从标题挪到页脚，新人可发现、老人不占首屏 */}
      <div
        style={{
          marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--fn-border-primary)',
          display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 11, color: 'var(--text-secondary)',
        }}
      >
        <span>↑↓ 选择</span>
        <span>Enter 执行</span>
        <span>Esc 关闭</span>
        <span>
          <code>{'>'}</code> 只搜命令
        </span>
        <span>
          <code>#</code> 只搜会话
        </span>
      </div>
    </Modal>
  );
}
