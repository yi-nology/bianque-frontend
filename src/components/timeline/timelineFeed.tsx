// 时间线投影装配（批H2 自 EventTimeline.tsx 拆出）：store 订阅 + conversationItems /
// buildRounds / stepTree / buildThoughtStream 投影 + 尾部合成节点（诊断等待/待开轮/
// 实况报告/等待响应，随 flat 装配）+ 扁平渲染列表（data-find/data-jump 包装 + 头像闸）
// + ⌘F 三视图文本源（treeFind/thoughtFind/findTexts）。
// 只做「投影组装喂入」：滚动/吸底/查找定位留在 EventTimeline.tsx，三视图渲染体在
// ./timelineViews。函数体逐字未动，仅随文件迁移。
import { App as AntApp } from 'antd';
import { Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useAssetNav } from '../../store/assetNavStore';
import { useSessionStore } from '../../store/sessionStore';
import type { DeltaBucket } from '../../store/sessionStore';
import { liveReportText } from '../../store/sessionStore';
import type { TimelineItem } from '../../types/domain';
import { collectChartsFromSteps, currentRoundSteps } from '../../utils/planReport';
import { buildRounds, lastTurnBoundaryAt, planRoundRows } from '../../runtime/projections/rounds';
import { findTextOf } from '../../runtime/projections/findText';
import { conversationItems } from '../../runtime/projections';
import { execTimeline } from '../../runtime/projections/trajectory';
import { stepTree, treeFindIndex, treeContextOf } from '../../runtime/projections/steps';
import { buildThoughtStream } from '../../runtime/projections/thought';
import { useExpertNames } from '../../hooks/useExpertNames';
import { useThrottledValue } from '../../hooks/useThrottledValue';
import { BianqueEmpty } from '../shared/BianqueEmpty';
import { BianquePulse } from '../shared/BianqueMark';
import { isPendingStart } from '../../utils/sessionStatus';
import { ReportCard } from './ReportCard';
import { useReportActions } from './useReportActions';
import type { ReportActions } from './useReportActions';
import {
  fadeUp,
  jumpKeyOf,
  roleOfItem,
  roundCollapseItem,
  roundSummaryItem,
  toTimelineItem,
  type BianqueTimelineProps,
  type TimelineEntryProps,
  type RowRole,
} from './timelineItems';
import { diagnosingItem } from './statusIndicators';
import type { RoundRef } from './RoundNav';

// 实质节点词表（模块级：每次 render 重建 Set 曾是无谓分配）。
const SUBSTANTIVE = new Set(['intent', 'step', 'step-group', 'approval', 'report', 'spawn']);
// 选择器未订阅时的稳定空值（引用相等 → zustand 不触发重渲染）
const EMPTY_DELTAS: Record<string, DeltaBucket> = {};

// 扁平渲染列表（流式视图行 + ⌘F 文本源的合体产物）：props=行渲染属性（已挂
// data-find/data-jump 包装），texts=平行查找文本，roles/avatars=行角色与头像闸。
export type TimelineFlat = {
  props: BianqueTimelineProps[];
  texts: string[];
  roles: RowRole[];
  avatars: boolean[];
  authors: (string | undefined)[]; // 用户行发言人（LoopForge 消息作者对齐；头像/悬停取它）
};

export interface TimelineFeedOptions {
  view: 'stream' | 'tree' | 'thoughts';
  findOpen: boolean; // 思维流查找索引只在查找条打开时订阅分片桶（见 findDeltas）
  readonly: boolean;
}

export function useTimelineFeed({ view, findOpen, readonly }: TimelineFeedOptions) {
  const { message } = AntApp.useApp();
  const navigate = useAssetNav((s) => s.navigate);
  const session = useSessionStore((s) => s.session);
  const steps = useSessionStore((s) => s.steps);
  const events = useSessionStore((s) => s.events);
  const approvals = useSessionStore((s) => s.approvals);
  const report = useSessionStore((s) => s.report);
  const reportDeltas = useSessionStore((s) => s.reportDeltas);
  const awaitingReply = useSessionStore((s) => s.awaitingReply);

  // 失败环节（供失败终态错误框的「定位失败环节」动作）：终态失败会话里最后一个失败环节。
  const failedStepId = useMemo(() => {
    if (session?.status !== 'failed') return null;
    for (let i = steps.length - 1; i >= 0; i--) {
      const s = steps[i];
      if (s.status === 'failed' || s.status === 'rejected' || s.status === 'expired') return s.id;
    }
    return null;
  }, [session?.status, steps]);

  // 终局报告的三个出口（沉淀为工作流 / 评估建议固化 / 按建议执行）已拆到
  // useReportActions.ts（批次四百零四）——同一语义域（终态报告的「下一步」）自成簇。
  const reportActions: ReportActions = useReportActions({ session, steps, readonly, message, navigate });

  // conversationItems 对全量 events 重建（安全审查遗留项 O(n²) 收口）：流式期 100ms 节流采样，
  // 重建频率 ≤10 次/秒；trailing 保证终态事件（报告/needs_review）最终必达。
  const throttledEvents = useThrottledValue(events, 100);
  // 关键图表聚合（报告内图表体验）：终态报告卡是纯 Markdown，各环节 plan_report 的
  // charts 只在本步结果里——汇总到报告卡免钻步骤。steps 变化（终态落齐）时重算；
  // 图表按轮归属（批次一百五十七追加，多轮实测）：中间轮报告卡不再挂历史轮图表。
  // 执行时间线（批次二百六十）：本轮步骤簿记确定性派生，恒排首位——先看「怎么走的」
  // 再看数据图；不足 2 步不生成（快问快答零噪声）。
  const reportCharts = useMemo(() => {
    const roundSteps = currentRoundSteps(steps, throttledEvents);
    const collected = collectChartsFromSteps(roundSteps);
    const exec = execTimeline(roundSteps);
    return exec ? [exec, ...collected] : collected;
  }, [steps, throttledEvents]);
  // 实况报告增量（SSE 真打字机）：delta 流进行中拼出实况 markdown；权威报告一旦
  // 到达（REST 拉取）即以权威为准（revealed 缓存保证同文秒出无重播）。
  const liveMarkdown = useMemo(
    () => (report === null ? liveReportText(reportDeltas) : null),
    [report, reportDeltas],
  );
  const items = useMemo(
    () => conversationItems({ session, steps, events: throttledEvents, approvals, report }),
    [session, steps, throttledEvents, approvals, report],
  );
  // 轮次导航（批次628）：用户气泡即一轮起点（目标续跑是系统合成，不计）；事件窗里
  // 没有 user_input 时自动隐藏（旧会话/纯系统事件）。
  const userRounds = useMemo<RoundRef[]>(() => {
    const out: RoundRef[] = [];
    for (const it of items) {
      if (it.kind === 'user-msg' && it.goalContinuation === undefined && it.ev) {
        out.push({ evId: it.ev.id, text: it.text, at: it.ev.occurred_at });
      }
    }
    return out;
  }, [items]);
  // 轮级折叠（批次四十一，对标 ZCode ConversationTurnGroup）：已收尾轮次的工作明细
  // 默认收成一行摘要（成功/待复核可展开，异常轮强制展开，进行中恒展开）。
  const finishedEvents = useMemo(
    () => throttledEvents.filter((e) => e.type === 'session_finished'),
    [throttledEvents],
  );
  const rounds = useMemo(() => buildRounds(items, finishedEvents), [items, finishedEvents]);
  const [roundExpanded, setRoundExpanded] = useState<Record<string, boolean>>({});
  // 报告卡裁决区块数据：最后一个带 stances 的合议卡（verdict_judged 留痕）→ 彩色徽章。
  const verdicts = useMemo(() => {
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.kind === 'verdict' && it.stances.length > 0) return it.stances;
    }
    return undefined;
  }, [items]);
  const treeRoots = useMemo(
    () => (view === 'tree' ? stepTree(steps, throttledEvents) : []),
    [view, steps, throttledEvents],
  );
  // 树形上下文头（对话/治理四类，待响应卡置顶）：树画拓扑，头给「问了什么、卡在哪」
  const treeContext = useMemo(() => (view === 'tree' ? treeContextOf(items) : []), [view, items]);
  // 树形回填并行组标题：step-group（专家会诊/巡检采集…）是流式视角的合成节点，树里
  // 只剩父环节的 children——按成员 id 反查组名，StepTree 在子树顶补回这层语义。
  const treeGroupTitle = useMemo(() => {
    if (view !== 'tree') return undefined;
    const byStep = new Map<number, string>();
    for (const it of items) {
      if (it.kind !== 'step-group') continue;
      for (const s of it.steps) byStep.set(s.step.id, it.title);
    }
    return byStep.size > 0 ? (stepId: number) => byStep.get(stepId) : undefined;
  }, [view, items]);

  // ── ⌘F 三视图文本源与锚点（批次四十二在流式打底，本轮补齐树形/思维流）──
  // 索引与渲染严格同序：树=上下文头 → 树深优先 → 尾部报告；思维流=未过滤顺序（agent
  // 过滤只改渲染，索引按卡 key 反查，避免过滤后错位）。只查当前视图可见内容——
  // 跨视图跳转是另一回事（思维流卡有 data-jump 联动回时间线）。
  const nameOf = useExpertNames();
  // 分片桶只在「思维流 + 查找条打开」时订阅：否则每个 reasoning_delta 帧都会让整条
  // 时间线跟着重渲染（未订阅时返回模块级常量，选择器引用相等 → 不触发）。
  const wantThoughtFind = view === 'thoughts' && findOpen;
  const findDeltas = useSessionStore((s) => (wantThoughtFind ? s.deltas : EMPTY_DELTAS));

  const treeFind = useMemo(() => {
    if (view !== 'tree') return null;
    // 尾部报告卡（与渲染同条件）：终报/实况报告二选一，互斥见下方两处渲染分支
    const tail =
      session?.status === 'succeeded' && report
        ? report
        : (!report || session?.status !== 'succeeded') && liveMarkdown
          ? liveMarkdown
          : undefined;
    return treeFindIndex(treeContext, treeRoots, tail);
  }, [view, treeContext, treeRoots, session?.status, report, liveMarkdown]);

  const thoughtFind = useMemo(() => {
    if (!wantThoughtFind) return null;
    const list = buildThoughtStream(events, steps, findDeltas);
    const idxByKey = new Map<string, number>();
    const texts = list.map((it, i) => {
      idxByKey.set(it.key, i);
      return `${nameOf(it.agent)}${it.iteration !== undefined ? ` · 第 ${it.iteration} 轮` : ''} ${it.text}`;
    });
    return { texts, idxByKey };
  }, [wantThoughtFind, events, steps, findDeltas, nameOf]);

  // 诊断等待屏：会话推进中但「本轮」尚无实质节点（意图路由/步骤/审批/报告——
  // 会话起点与"用户输入"回显不算）→ 插入心电动画节点告知引擎在工作。
  // 多轮续跑时按轮次边界判断：只看最后一个会话起点/用户消息之后的节点，
  // 否则上一轮的意图/步骤会永久压住等待屏（续跑轮意图分类 10s+ 全程干等）。
  const kinds = items.map((i) => i.kind);
  const roundBoundary = Math.max(kinds.lastIndexOf('session-start'), kinds.lastIndexOf('user-msg'));
  const roundTail = roundBoundary < 0 ? items : items.slice(roundBoundary + 1);
  const diagnosing =
    session && session.status === 'running' &&
    !roundTail.some((i) => SUBSTANTIVE.has(i.kind));
  // 会话在跑（不管本轮有没有实质内容）⇒ 底部常驻生成指示槽（octop generatingSlot）。
  // created（待开轮骨架，批673）不在跑——渲染「待开轮」空态而非诊断等待屏。
  const sessionRunning = !!session && session.status === 'running';
  const pendingStart = !!session && isPendingStart(session.status);
  // 计时基准：**本轮**起点（最近一次轮次开始 / 用户提问）的事件时间——稳定，不随重渲染漂移。
  //
  // ⚠️ 曾用「会话第一个 session-start」⇒ 多轮会话里新一轮刚发起就显示「正在诊断… 5m26s」
  // （43 实弹：02:02 发问、底部立刻 326s，用户以为新问题卡了 5 分钟）。用户要读的是
  // **这一问**等多久 —— 本轮还没有轮次起点（极端首帧）才回落到会话起点。
  const waitingSince = useMemo(() => {
    const boundary = roundBoundary >= 0 ? items[roundBoundary] : undefined;
    const ev = boundary && (boundary.kind === 'session-start' || boundary.kind === 'user-msg') ? boundary.ev : undefined;
    const boundaryAt = ev ? new Date(ev.occurred_at).getTime() : NaN;
    if (!Number.isNaN(boundaryAt)) return boundaryAt;
    const first = items.find((i) => i.kind === 'session-start');
    if (first) {
      const t = new Date(first.ev.occurred_at).getTime();
      if (!Number.isNaN(t)) return t;
    }
    return Date.now();
  }, [items, roundBoundary]);
  const diagnosingNode: TimelineEntryProps | null = diagnosing ? diagnosingItem(waitingSince) : null;

  // 待开轮空态（骨架会话专属）：插画 + 一句话指引，替代「专家即将就位·已等待 Xs」
  // 的诊断等待屏（那暗示引擎在工作，实际在等用户输入开轮）。
  const pendingStartNode: TimelineEntryProps | null = pendingStart
    ? { color: 'default', content: (
        <div className="fade-up" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '26px 0 10px' }}>
          <BianqueEmpty />
          <Typography.Text type="secondary" style={{ marginTop: 10, fontSize: 13 }}>
            会话已创建，输入问题以发起本轮诊断
          </Typography.Text>
        </div>
      ) }
    : null;

  // 报告占位节点放行尾：succeeded 但报告未拉到时不突兀
  const pendingReport = useMemo((): TimelineEntryProps | null => {
    if (!(session?.status === 'succeeded' && report === null)) return null;
    return {
          color: 'gray',
          content: (
            <span style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <BianquePulse />
              正在生成处理报告…
            </span>
          ),
    };
  }, [session?.status, report]);

  // 等待响应指示：终态追问已发出（awaitingReply）但状态尚未翻转为 created/running 的
  // 空窗（SSE 重连最长 8s+）——时间线尾部的心电跳动提示「输入已被接收」；状态一翻转
  // 即由诊断等待屏接管，本轮 session_created 到达时彻底解除。
  const awaitingTail = useMemo((): TimelineEntryProps | null => {
    if (!(awaitingReply && session !== null && ['succeeded', 'failed', 'cancelled'].includes(session.status))) {
      return null;
    }
    return {
      color: 'blue',
      content: (
        <div className="fade-up">
          <span style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--fn-color-brand)' }}>
            <BianquePulse />
            已接收你的输入，正在唤醒新一轮编排…
          </span>
        </div>
      ),
    };
  }, [awaitingReply, session]);

  // 扁平渲染列表（批次四十二）：每项挂 data-find 锚点 + 平行查找文本，供 ⌘F 会话内查找；
  // 一百五十二起同 div 兼挂 data-jump 锚点（诊断大脑详情条目跳回定位）。
  const flat = useMemo<TimelineFlat>(() => {
    const props: BianqueTimelineProps[] = [];
    const texts: string[] = [];
    const roles: RowRole[] = [];
    // 头像只在**一个助手回合的首行**出现（octop assistantTurn:223-232 + MessageBubble.tsx:103
    // 「Hide when the turn already shows one on the process row」）——回合内后续的过程卡
    // 不重复挂头像，否则一轮下来 5 个同款葫芦排成一列（实弹截图）。
    //
    // ⚠️ 回合的边界是**用户输入**，不是 round 段：buildRounds 把「意图/派工/会诊/报告」
    // 各自切成独立段（实弹：一次提问产出 4 段）⇒ 按段判会变成每段一个头像 ⇒ 等于没做。
    // ⇒ 判据：遇到用户行即开新回合，回合内第一行引擎内容带头像，其余不带。
    const avatars: boolean[] = [];
    const authors: (string | undefined)[] = [];
    let turnAvatarUsed = false;
    const push = (
      p: BianqueTimelineProps,
      text: string,
      jump?: string,
      role: RowRole = 'engine',
      avatar = true,
      author?: string,
    ) => {
      const idx = props.length;
      texts.push(text);
      roles.push(role);
      avatars.push(role === 'user' ? false : avatar);
      authors.push(author);
      props.push({ ...p, content: <div data-find={idx} data-jump={jump}>{p.content}</div> });
    };
    // 回合内引擎行的头像闸：首行放行，之后关掉。
    const engineRow = (avatar: boolean) => {
      const show = !turnAvatarUsed && avatar;
      turnAvatarUsed = true;
      return show;
    };
    // 历史轮结论的「已废弃」判定（批次六百一十九）：结论时刻早于**最后一处新回合起点**
    //（用户输入/会话起点）⇒ 该结论已被后续对话取代。按**时间**判，不按渲染序——快照
    // fallback 步骤追加在事件条目之后会让渲染序失真（CDP 实弹 2026-11-20）。终态报告
    // 不是回合起点（见 lastTurnBoundaryAt 注释）。
    const lastTurnMs = Date.parse(lastTurnBoundaryAt(rounds));
    const supersededOf = (it: TimelineItem): boolean => {
      if (it.kind !== 'round-report' || !it.at) return false;
      const ms = Date.parse(it.at);
      return Number.isFinite(ms) && Number.isFinite(lastTurnMs) && ms < lastTurnMs;
    };
    for (const row of planRoundRows(rounds, (key) => !!roundExpanded[key])) {
      if (row.kind === 'summary') {
        const key = row.seg.key;
        props.push(roundSummaryItem(row.seg, () => setRoundExpanded((m) => ({ ...m, [key]: true }))));
        texts.push('');
        roles.push('engine');
        avatars.push(engineRow(true)); // 折叠态整轮只剩摘要行+外露结论 ⇒ 头像归摘要行
        authors.push(undefined);
        continue;
      }
      if (row.kind === 'collapse') {
        const key = row.seg.key;
        const collapseProps = roundCollapseItem(row.seg, () => setRoundExpanded((m) => ({ ...m, [key]: false })));
        props.push(collapseProps);
        texts.push('');
        roles.push('engine');
        avatars.push(false); // 收尾行不重复头像
        authors.push(undefined);
        continue;
      }
      const item = row.item;
      const role = roleOfItem(item);
      if (row.kind === 'item' && role === 'user') turnAvatarUsed = false; // 新回合从用户输入开始
      push(
        toTimelineItem(item, verdicts, reportCharts, readonly, {
          superseded: supersededOf(item),
        }),
        findTextOf(item),
        jumpKeyOf(item),
        role,
        role === 'user' ? false : engineRow(true),
        item.kind === 'user-msg' ? item.author : undefined,
      );
    }
    // 实况报告卡（SSE 真打字机）：delta 流到达即开卡，边收边渲染；权威报告到达后
    // 本卡消失、由 conversationItems 的 report 项接管（同文 revealed 缓存秒出，无跳变）。
    if (liveMarkdown) {
      push(
        {
          eventId: 'synthetic-live-report', // 批G3：尾部合成行单例，稳定名与事件行键空间隔离
          color: 'green',
          content: fadeUp(
            <ReportCard markdown={liveMarkdown} sessionID={session?.session_id} verdicts={verdicts} charts={reportCharts} />,
          ),
        },
        liveMarkdown,
        undefined,
        'engine',
        engineRow(true),
      );
    }
    // 尾部合成行（批G3）：单例槽位各持稳定名——它们随投影逐帧重建对象，但行身份
    // 不变 ⇒ 补页/插入行时 React 按 key 复用节点，动画与展开态不重来。
    if (awaitingTail) push({ ...awaitingTail, eventId: 'synthetic-awaiting-tail' }, '', undefined, 'engine', false);
    if (pendingStartNode) push({ ...pendingStartNode, eventId: 'synthetic-pending-start' }, '', undefined, 'engine', false);
    if (diagnosingNode) push({ ...diagnosingNode, eventId: 'synthetic-diagnosing' }, '', undefined, 'engine', false);
    if (pendingReport && !liveMarkdown) {
      push({ ...pendingReport, eventId: 'synthetic-pending-report' }, report ?? '', undefined, 'engine', engineRow(true));
    }
    return { props, texts, roles, avatars, authors };
  }, [rounds, verdicts, roundExpanded, awaitingTail, diagnosingNode, pendingStartNode, pendingReport, report, liveMarkdown, reportCharts, session?.session_id, readonly]);

  // memo 包一层：条件三元每次 render 造新数组会让 findMatches 的依赖恒变（每次都重算）
  const findTexts = useMemo(
    () => (view === 'tree' ? treeFind?.texts ?? [] : view === 'thoughts' ? thoughtFind?.texts ?? [] : flat.texts),
    [view, treeFind, thoughtFind, flat.texts],
  );

  return {
    session,
    steps,
    events,
    report,
    failedStepId,
    reportActions,
    items,
    rounds,
    roundExpanded,
    setRoundExpanded,
    userRounds,
    verdicts,
    reportCharts,
    liveMarkdown,
    treeRoots,
    treeContext,
    treeGroupTitle,
    treeFind,
    thoughtFind,
    findTexts,
    diagnosing,
    diagnosingNode,
    waitingSince,
    sessionRunning,
    pendingStart,
    flat,
  };
}
