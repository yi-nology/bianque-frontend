// 时间线主视图（批H2 拆分装配点）：投影组装喂入在 ./timelineFeed（store 订阅→
// items/rounds/树/思维流/合成节点/flat），三视图渲染体在 ./timelineViews（流式/树形/
// 思维流）；本文件保留视图偏好、吸底滚动、补页交互、滚动记忆、⌘F 查找接线与装配渲染。
// 渲染分派 timelineItems.tsx 不动（批次三百五十一「簇内边变簇外边」教训——只消费不改）。
import { Button, Segmented, Space, Tooltip } from 'antd';
import { lsGetString, lsSetString } from '../../utils/localStorage';
import { DownOutlined, SearchOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAutoScroll } from '../../hooks/useAutoScroll';
import { useHotkeys } from '../../hooks/useHotkeys';
import { noteScroll, recallScroll } from '../../utils/sessionScrollMemory';
import { shouldPrefetchEarlier } from '../../utils/historyPrefetch';
import { useSessionStore } from '../../store/sessionStore';
import { useConnectionGrace } from '../../hooks/useConnectionGrace';
import { isTerminalStatus } from '../../utils/sessionStatus';
import { ErrorPanel, ErrorPanelActions } from '../shared/ErrorPanel';
import { BianqueMark } from '../shared/BianqueMark';
import { failureReasonOf } from './timelineItems';
import { LiveActivity, StaleNote } from './statusIndicators';
import { RoundNav } from './RoundNav';
import { SessionFindBar, useSessionFind } from './useSessionFind';
import { QueueCard } from './QueueCard';
import { TodoProgressPanel } from '../session/TodoProgressPanel';
import { useTimelineFeed } from './timelineFeed';
import { StreamTimelineView, ThoughtsTimelineView, TreeTimelineView } from './timelineViews';

// 时间线视图偏好键（跨会话持久，值 ∈ stream|tree|thoughts）
const VIEW_PREF_KEY = 'bq.timeline.view';

export function EventTimeline({ readonly = false }: { readonly?: boolean }) {
  // 连接态（批次623）：断连时内容面给「可能不是最新」提示；首屏无内容时给骨架。
  const connected = useSessionStore((s) => s.connected);
  const sessionStatus = useSessionStore((s) => s.session?.status);
  // 内容面断连提示与头部胶囊同源（useConnectionGrace）：切会话/新建的 bootstrap
  // 衔接窗不闪；终态会话 SSE 主动关闭是预期行为，不是「内容可能不是最新」。
  const staleVisible = useConnectionGrace();
  const bumpReconnect = useSessionStore((s) => s.bumpReconnect);
  const [view, setView] = useState<'stream' | 'tree' | 'thoughts'>(() => {
    // 视图偏好持久化（跨会话，同 reportView 跨会话偏好先例）：切一次记一次，重挂载/
    // 换会话/刷新沿用——每次都弹回流式，用树形复盘的人得反复重切。
    const v = lsGetString(VIEW_PREF_KEY);
    return v === 'tree' || v === 'thoughts' ? v : 'stream';
  });
  const changeView = useCallback((v: 'stream' | 'tree' | 'thoughts') => {
    setView(v);
    lsSetString(VIEW_PREF_KEY, v);
  }, []);

  // 会话内查找（批次四十二，对标 ZCode TaskFindDialog）：⌘F 唤起非模态查找条，
  // 对时间线全部条目文本做多词 AND 子串匹配，Enter/Shift+Enter 循环定位。
  // 快捷键走 useHotkeys 注册中心（批二百九十九追一收编，WIP 清场后）；skipInputs=
  // false——查找条在输入框聚焦时也应能唤起（CommandPalette ⌘K 同款）。
  const [findOpen, setFindOpen] = useState(false);

  // 投影装配喂入（批H2 拆出）：store 订阅 + 三视图全部派生数据（含报告三出口动作态）。
  const feed = useTimelineFeed({ view, findOpen, readonly });
  const { session, items, failedStepId, rounds, roundExpanded, setRoundExpanded } = feed;

  // 轮次导航跳转（批次628）：滚到该轮用户气泡并闪一下（复用 ⌘F 定位的视觉反馈）。
  const { ref: scrollRef, pinned, stickToBottom } = useAutoScroll<HTMLDivElement>(
    view === 'stream' ? items : feed.treeRoots,
  );
  const jumpToRound = useCallback((evId: number) => {
    const el = scrollRef.current?.querySelector(`[data-jump="ev-${evId}"]`) as HTMLElement | null;
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('find-flash');
    window.setTimeout(() => el.classList.remove('find-flash'), 1200);
  }, [scrollRef]);

  // 「加载更早」（批二百九十三追一）：store 千条窗之前被裁的段按页补回，按钮只在
  // 有缺段（eventsDropped>0）且未补到会话起点时露出。点击时视口锚定——上方补页内容
  // 长高，按高度差回拨 scrollTop 保住阅读位置（吸底跟随由 useAutoScroll 自管：点击
  // 时必已上翻，pinned=false 不会被拉底）。
  const eventsDropped = useSessionStore((s) => s.eventsDropped);
  const earlierLoading = useSessionStore((s) => s.earlierLoading);
  const earlierExhausted = useSessionStore((s) => s.earlierExhausted);
  const loadEarlier = useSessionStore((s) => s.loadEarlier);
  const onLoadEarlier = useCallback(() => {
    const el = scrollRef.current;
    const prevH = el?.scrollHeight ?? 0;
    const prevTop = el?.scrollTop ?? 0;
    void loadEarlier().then(() => {
      requestAnimationFrame(() => {
        if (el) el.scrollTop = prevTop + (el.scrollHeight - prevH);
      });
    });
  }, [loadEarlier, scrollRef]);

  // 会话状态经 ref 供落点判定（刻意不进 deps：状态翻转不该重算落点——succeeded 那刻
  // 若重算，正看尾部的用户会被拽回顶部）。
  const statusRef = useRef(session?.status);
  statusRef.current = session?.status;

  // 视图切换落点：流式=跟着最新（吸底）；树形/思维流在**终态会话**从头读——两者是
  // 文档态，落在尾部直接看到终报，树根与首轮思考全被甩出视口。**运行中仍吸底**：
  // 切过去就是看实时进展的，落顶会顺带把跟随权关掉（scrollTop=0 → pinned=false →
  // useAutoScroll 的 stick 不再接管），此后新环节/新思考永远进不了视口。
  // waiting_approval 不算运行态：待响应卡在树形上下文头里置顶，落顶即所见。
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const st = statusRef.current;
    const running = st === 'running' || st === 'created';
    if (view === 'stream' || running) {
      stickToBottom();
      return;
    }
    el.scrollTop = 0;
  }, [view, scrollRef, stickToBottom]);

  // 思维流 → 时间线联动：看到一段思考想知道当时在跑什么。两步：先把该步骤所在轮
  // 展开（收起轮里根本没有 data-jump 锚点，直接切视图会白滚动），再切流式滚动定位。
  // 并行组成员没有独立卡，锚点挂在组卡上（jumpKeyOf 同源），此处把成员 id 换成组锚 id。
  const jumpToStep = useCallback(
    (stepId: number) => {
      const group = items.find((i) => i.kind === 'step-group' && i.steps.some((s) => s.step.id === stepId));
      const anchor = group && group.kind === 'step-group' ? group.steps[0].step.id : stepId;
      const seg = rounds.find((s) =>
        (s.items ?? []).some(
          (i) =>
            (i.kind === 'step' && i.node.step.id === stepId) ||
            (i.kind === 'step-group' && i.steps.some((g) => g.step.id === stepId)),
        ),
      );
      if (seg && !roundExpanded[seg.key]) setRoundExpanded((m) => ({ ...m, [seg.key]: true }));
      changeView('stream');
      const sel = `[data-jump="step-${anchor}"]`;
      // 状态提交 + 轮展开渲染后锚点才在 DOM：双 rAF 起步，未就绪再补几帧
      const tryJump = (n: number) => {
        const el = scrollRef.current?.querySelector(sel);
        if (el) {
          el.scrollIntoView({ block: 'center', behavior: 'smooth' });
          el.classList.add('find-flash');
          setTimeout(() => el.classList.remove('find-flash'), 1200);
          return;
        }
        if (n < 6) requestAnimationFrame(() => tryJump(n + 1));
      };
      requestAnimationFrame(() => requestAnimationFrame(() => tryJump(0)));
    },
    [items, rounds, roundExpanded, setRoundExpanded, changeView, scrollRef],
  );

  // 打开待审批会话：首个待审批卡就绪后自动滚到它并高亮一次（不用到底部翻找）
  const sessionId = session?.session_id ?? null;

  // 会话滚动记忆（批次六百三十九，ZCode chatSessionScrollMemory 对标）：切走记
  // scrollTop，切回恢复阅读位置。判据面：仅 stream 视图 + 终态会话恢复——运行中切回
  // = 看实时进展，吸底语义不破（跟随权不抢）；恢复点不在底部时 scroll 事件翻转
  // pinned，「回到底部」钮自然浮出，用户仍可一键回尾。恢复动作在 hook 的 stick effect
  // 之后执行（同提交内 hook 先声明先跑），恢复点胜出、无中间帧闪底。
  const restorePendingRef = useRef<{ sid: string; top: number } | null>(null);
  const prevSidRef = useRef<string | null>(null);
  // 记录：scroll 事件 passive 直写（Map set 便宜；程序化赋值也会经此记录同值）。
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !sessionId) return;
    const onSave = () => noteScroll(sessionId, el.scrollTop);
    el.addEventListener('scroll', onSave, { passive: true });
    return () => el.removeEventListener('scroll', onSave);
  }, [sessionId, scrollRef]);
  // 切换检测：会话 id 变化时预取上次位置（终态与 stream 视图判定延迟到恢复触发——
  // 详情/事件异步回包，切换瞬间 session 可能尚未就位）。
  useEffect(() => {
    if (prevSidRef.current === sessionId) return;
    prevSidRef.current = sessionId;
    if (!sessionId) return;
    const top = recallScroll(sessionId);
    if (top !== undefined && top > 0) restorePendingRef.current = { sid: sessionId, top };
  }, [sessionId]);
  // 历史分页预取（批次六百四十一，ZCode historyPrefetchTriggerPx 对标）：接近顶部前
  // 2 个视口高度即自动补更早页——「加载更早」从手动按钮升级为滚动即得（手动钮保留为
  // 首帧兜底与加载态指示）。判据单源 utils/historyPrefetch，防重复：loading 中不触发。
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      if (shouldPrefetchEarlier(el.scrollTop, el.clientHeight, {
        hasMore: eventsDropped > 0,
        loading: earlierLoading,
        exhausted: earlierExhausted,
      })) {
        onLoadEarlier();
      }
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [eventsDropped, earlierLoading, earlierExhausted, onLoadEarlier, scrollRef]);

  // 恢复触发：pending 就位 + stream 视图 + 终态 + 内容首帧渲染完成。非终态清意图
  // （运行中吸底）；内容未到保持 pending 等下一帧。
  useEffect(() => {
    const p = restorePendingRef.current;
    if (!p || p.sid !== sessionId || view !== 'stream') return;
    if (session && !['succeeded', 'failed', 'cancelled'].includes(session.status)) {
      restorePendingRef.current = null;
      return;
    }
    if (items.length === 0) return;
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = p.top;
      restorePendingRef.current = null;
    }
  }, [sessionId, view, items.length, session?.status, scrollRef, items]);
  const hasPendingApproval = items.some((i) => i.kind === 'approval' && i.approval.status === 'pending');
  const locatedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!sessionId || session?.status !== 'waiting_approval') return;
    if (locatedRef.current === sessionId || !hasPendingApproval) return;
    const t = setTimeout(() => {
      const el = scrollRef.current?.querySelector('[data-pending-approval]');
      if (!el) return;
      locatedRef.current = sessionId;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el.classList.add('approval-flash');
      setTimeout(() => el.classList.remove('approval-flash'), 1600);
    }, 300);
    return () => clearTimeout(t);
  }, [sessionId, session?.status, hasPendingApproval, scrollRef]);

  useHotkeys({
    id: 'EventTimeline',
    keys: ['Mod+f'],
    desc: '会话内查找',
    skipInputs: false,
    handler: (e: KeyboardEvent) => {
      e.preventDefault();
      setFindOpen(true);
      find.resetCursor();
    },
  });
  // 查找面（匹配/定位/浮条）已拆到 useSessionFind.tsx（批次四百零四）——自成一套状态与
  // 定位链，与三视图装配解耦；此处只提供文本源与滚动容器。
  const find = useSessionFind({ texts: feed.findTexts, scrollRef });
  // 切视图=整批匹配集换血：游标回零，否则 3/7 的游标会停在新集合之外
  useEffect(() => {
    find.resetCursor();
  }, [view, find]);

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>
      {/* 回到底部悬浮钮（批次三十七，对标 ZCode ConversationTimeline）：用户上翻脱离
          跟随权后出现，点击恢复吸底——流式推送不再把人从历史位置拽走 */}
      {!pinned && (
        /* octop 对标：居中毛玻璃药丸（带文案），此前是右下角圆形钮。 */
        <Button className="back-to-bottom" onClick={stickToBottom} aria-label="回到底部">
          <DownOutlined />
          <span>回到底部</span>
        </Button>
      )}
      {findOpen && (
        <SessionFindBar
          query={find.query}
          cursor={find.cursor}
          matchCount={find.matches.length}
          onQueryChange={find.setQuery}
          onStep={find.step}
          onClose={() => setFindOpen(false)}
        />
      )}
      <div ref={scrollRef} className="chat-scroll">
      <div className="chat-wrap">
        {/* 断连提示（批次623）：只在内容面已有东西时出现——否则骨架/等待屏已表达
            「尚未就绪」，两条提示叠加只是噪音。 */}
        {staleVisible && !isTerminalStatus(sessionStatus) && items.length > 0 && (
          <StaleNote onReconnect={bumpReconnect} />
        )}
        <div className="timeline-switcher">
          {/* 执行进程胶囊占切换条左端（todo_updated 驱动）：收起态零遮挡——旧的右上
              绝对定位浮层盖住首条用户气泡与思维流首卡时钟，三视图通病 */}
          <div className="timeline-switcher-left">
            <TodoProgressPanel />
            <RoundNav rounds={feed.userRounds} onJump={jumpToRound} />
          </div>
          <Space size={4}>
            <Segmented
              size="small"
              value={view}
              onChange={(v) => changeView(v as 'stream' | 'tree' | 'thoughts')}
              options={[
                { label: '流式', value: 'stream' },
                { label: '树形', value: 'tree' },
                { label: '思维流', value: 'thoughts' },
              ]}
            />
            <Tooltip title="会话内查找（⌘F）">
              <Button size="small" type="text" icon={<SearchOutlined />} onClick={() => setFindOpen(true)} aria-label="会话内查找" />
            </Tooltip>
          </Space>
        </div>
        {eventsDropped > 0 && !earlierExhausted && (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '2px 0 6px' }}>
            <Button size="small" type="text" loading={earlierLoading} onClick={onLoadEarlier}>
              加载更早（约 {eventsDropped} 条不在窗内）
            </Button>
          </div>
        )}
        {view === 'tree' ? (
          <TreeTimelineView
            session={session}
            report={feed.report}
            liveMarkdown={feed.liveMarkdown}
            items={items}
            treeRoots={feed.treeRoots}
            treeContext={feed.treeContext}
            treeGroupTitle={feed.treeGroupTitle}
            treeFind={feed.treeFind}
            verdicts={feed.verdicts}
            reportCharts={feed.reportCharts}
            readonly={readonly}
            diagnosing={feed.diagnosing}
            waitingSince={feed.waitingSince}
            reportActions={feed.reportActions}
          />
        ) : view === 'thoughts' ? (
          <ThoughtsTimelineView
            diagnosing={feed.diagnosing}
            waitingSince={feed.waitingSince}
            thoughtFind={feed.thoughtFind}
            onJumpTo={jumpToStep}
          />
        ) : (
          <StreamTimelineView
            items={items}
            flat={feed.flat}
            diagnosing={feed.diagnosing}
            waitingSince={feed.waitingSince}
            connected={connected}
          />
        )}
        {/* 排队中气泡（批E1）：末轮报告卡之后——运行中注入的输入在此一目了然（位次/
            摘要），「提前执行/撤回」就地操作；空队列组件自身不渲染。排队面挂**内容之后
            活动胶囊之前**：它表达的是「下一轮有什么」，优先级低于生成中指示。
            key=sessionId（M-1）：切会话强制重挂，busyId 操作锁不跨会话残留。 */}
        {sessionId && (
          <QueueCard key={sessionId} sessionID={sessionId} readonly={readonly} />
        )}
        {/* 底部会话状态**唯一出口**（本次）：有流式正文 ⇒ 流式卡（卡头带相位词+计时）；
            否则 ⇒ 活动胶囊条。旧实现这里是 GeneratingSlot + 尾随 LiveOutputStream 两条
            通道，「正在诊断」与「正在输出」同屏双写。树形视图的流式卡内嵌在环节卡里
            （StepTree），此处只播相位词不重复建卡。 */}
        {feed.sessionRunning && items.length > 0 && (
          <LiveActivity since={feed.waitingSince} showPanel={view === 'stream'} />
        )}
        {/* 失败终态独立成框（octop errorMessageBox）：此前失败只混在时间线里，
            与「会话加载失败」等其它失败面形态各异 ⇒ 运维看失败没有统一心智模型。 */}
        {session?.status === 'failed' && (
          <div className="chat-msg-row chat-msg-row--engine">
            <div className="chat-msg-avatar" aria-hidden>
              <BianqueMark size={20} plain />
            </div>
            <div className="chat-msg-body">
              <ErrorPanel
                title="本会话以失败终态结束"
                detail={failureReasonOf(feed.events, feed.steps)}
                tags={[
                  { key: 'status', value: 'failed' },
                  { key: 'case_id', value: session.case_id },
                ]}
                actions={
                  failedStepId ? (
                    <ErrorPanelActions onRetry={() => jumpToStep(failedStepId)} retryLabel="定位失败环节" />
                  ) : undefined
                }
              />
            </div>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
