// 三视图装配（批H2 自 EventTimeline.tsx 拆出）：流式（chat-msg-list 栅格，空态四变体）
// / 树形（上下文头 + StepTree 拓扑 + 尾报卡）/ 思维流（ThoughtStream）三个分支的渲染体。
// JSX 与 DOM 属性逐字未动；数据经 props 从投影装配（./timelineFeed 的 useTimelineFeed）
// 喂入，视图自身只补一条视图内订阅（流式头像槽的当前身份）。渲染分派主文件
// timelineItems.tsx 不动（批次三百五十一「簇内边变簇外边」教训——本文件只消费它）。
import { Empty, Timeline } from 'antd';
import { useAuthStore } from '../../store/authStore';
import type { SessionView } from '../../types/api';
import type { ChartSpecVM, StepTreeVM, TimelineItem } from '../../types/domain';
import type { TreeFindIndex } from '../../runtime/projections/steps';
import { BianqueMark } from '../shared/BianqueMark';
import { ReportCard } from './ReportCard';
import { StepTree } from './StepTree';
import { ThoughtStream } from './ThoughtStream';
import { diagnosingItem, TimelineSkeleton } from './statusIndicators';
import { jumpKeyOf, toTimelineItem } from './timelineItems';
import type { ReportActions } from './useReportActions';
import type { TimelineFlat } from './timelineFeed';

// 树形视图：上下文头（对话/治理四类，待响应卡置顶）→ 步骤拓扑 → 尾部终报/实况报告卡。
export function TreeTimelineView(props: {
  session: SessionView | null;
  report: string | null;
  liveMarkdown: string | null;
  items: TimelineItem[];
  treeRoots: StepTreeVM[];
  treeContext: TimelineItem[];
  treeGroupTitle?: (stepId: number) => string | undefined;
  treeFind: TreeFindIndex | null;
  verdicts?: { agent: string; stance: string; reason?: string }[];
  reportCharts: ChartSpecVM[];
  readonly: boolean;
  diagnosing: boolean | null;
  waitingSince: number;
  reportActions: ReportActions;
}) {
  const {
    session, report, liveMarkdown, items, treeRoots, treeContext, treeGroupTitle,
    treeFind, verdicts, reportCharts, readonly, diagnosing, waitingSince, reportActions,
  } = props;
  return items.length === 0 && treeRoots.length === 0 && !diagnosing ? (
    <Empty description="暂无环节：等待编排推进或 SSE 回放" style={{ marginTop: 48 }} />
  ) : (
    <>
      {/* 上下文头：用户提问/意图路由/审批与派工（待响应卡置顶）——树画拓扑，
          头给「问了什么、卡在哪」；纯观测类（通知/裁决/产物）留在流式视图 */}
      {treeContext.length > 0 && (
        <Timeline
          items={treeContext.map((it, j) => {
            // eventId 只服务流式视图行 key（批G3）；树形走 antd Timeline，剥掉
            // 免得未知字段随 items 透传进 antd 内部渲染。
            const { eventId: _rowKey, ...p } = toTimelineItem(it, verdicts, reportCharts, readonly);
            // 复用流式的条目包装：data-find=⌘F 锚点（序与 treeFind.texts 同步），
            // data-jump=诊断大脑详情跳回定位；节点圆点与尾巴已被 .chat-wrap CSS
            // 隐去，Timeline 只用来吃行间距
            return {
              ...p,
              content: (
                <div data-find={treeFind ? j : undefined} data-jump={jumpKeyOf(it)}>
                  {p.content}
                </div>
              ),
            };
          })}
        />
      )}
      {treeRoots.length > 0 ? (
        <StepTree roots={treeRoots} groupTitleOf={treeGroupTitle} findIndexOf={treeFind?.stepIdx} />
      ) : diagnosing ? (
        // 引擎在编排但本轮尚无环节：三视图共用同一张等待屏，切过去不再是一句冷 Empty
        <Timeline items={[diagnosingItem(waitingSince)]} />
      ) : (
        <Empty description="暂无环节：等待编排推进或详情回包" style={{ marginTop: 48 }} />
      )}
      {/* 活输出已内嵌运行环节卡片（StepTree 按 step 归属过滤），不再树尾重复挂载 */}
      {session?.status === 'succeeded' && report && (
        <div data-find={treeFind && treeFind.tailIdx >= 0 ? treeFind.tailIdx : undefined}>
          <ReportCard sessionID={session?.session_id} markdown={report} verdicts={verdicts} charts={reportCharts} promotable={reportActions.promotable} promoting={reportActions.promoting} onPromote={reportActions.onPromote} draftable={reportActions.draftable} drafting={reportActions.drafting} onDraft={reportActions.onDraft} adviceHandoff={reportActions.handoffReady} handoffLabel={reportActions.planHandoff ? '按计划执行' : undefined} handoffLoading={reportActions.handoffLoading} onAdviceHandoff={reportActions.onAdviceHandoff} />
        </div>
      )}
      {(!report || session?.status !== 'succeeded') && liveMarkdown && (
        <div data-find={treeFind && treeFind.tailIdx >= 0 ? treeFind.tailIdx : undefined}>
          <ReportCard sessionID={session?.session_id} markdown={liveMarkdown} verdicts={verdicts} charts={reportCharts} />
        </div>
      )}
    </>
  );
}

// 思维流视图：分片驱动的思考卡流；诊断等待屏作兜底，查找锚点与跳回联动经 props。
export function ThoughtsTimelineView(props: {
  diagnosing: boolean | null;
  waitingSince: number;
  thoughtFind: { texts: string[]; idxByKey: Map<string, number> } | null;
  onJumpTo: (stepId: number) => void;
}) {
  const { diagnosing, waitingSince, thoughtFind, onJumpTo } = props;
  return (
    <ThoughtStream
      fallback={diagnosing ? <Timeline items={[diagnosingItem(waitingSince)]} /> : undefined}
      findIndexOf={thoughtFind?.idxByKey}
      onJumpTo={onJumpTo}
    />
  );
}

// 流式视图：消息流三栏栅格行（头像槽 | 文本轨 | 头像槽）；空态按
// 诊断等待 / 断连骨架 / 空清单三变体（与原分支 ternary 同形）。
export function StreamTimelineView(props: {
  items: TimelineItem[];
  flat: TimelineFlat;
  diagnosing: boolean | null;
  waitingSince: number;
  connected: boolean;
}) {
  const { items, flat, diagnosing, waitingSince, connected } = props;
  // 用户头像槽取当前身份首字母（octop msgUserAvatar：头像独立成列，不塞进气泡内）
  const identity = useAuthStore((s) => s.identity);
  if (items.length === 0) {
    return diagnosing ? (
      <div className="chat-msg-row chat-msg-row--engine">
        <div className="chat-msg-avatar" aria-hidden>
          <BianqueMark size={20} plain />
        </div>
        <div className="chat-msg-body">{diagnosingItem(waitingSince).content}</div>
      </div>
    ) : !connected ? (
      /* 首屏历史同步中（批次623）：快照已到、事件面还没补齐——给对话形状的
         骨架，而不是「暂无事件」这种看起来像最终结论的空态。 */
      <TimelineSkeleton />
    ) : (
      <Empty description="暂无事件：等待引擎推进或 SSE 回放" style={{ marginTop: 48 }} />
    );
  }
  return (
    /* octop 对标：消息流改为三栏栅格行（头像槽 | 文本轨 | 头像槽）。
       原 antd Timeline 的点线脊柱已在 .chat-wrap CSS 里隐去——保留它只是为拿行间距，
       现在行距由 .chat-msg-row 的 margin-bottom 承担，栅格得自己排。 */
    <div className="chat-msg-list">
      {flat.props.map((p, i) => {
        const role = flat.roles[i] ?? 'engine';
        const showAvatar = flat.avatars[i] !== false;
        // 用户行头像取该条消息的发言人（LoopForge 消息作者对齐；旧事件回落当前身份）
        const author = role === 'user' ? (flat.authors?.[i] || identity) : identity;
        return (
          /* 批G3：行 key=底层身份（事件 id / 环节 id / 合成锚点），不再用数组序——
             「加载更早」上方补页时行索引整体错位，key={i} 会让 React 复用旧 DOM 装
             新内容 ⇒ fade-up 动画整列重播、已展开 details 展开态丢失。 */
          <div key={p.eventId ?? i} className={`chat-msg-row chat-msg-row--${role}`}>
            {role === 'user' ? (
              <>
                <div className="chat-msg-body">{p.content}</div>
                <div className="chat-msg-avatar chat-msg-avatar--user" aria-hidden title={author}>
                  {(author || '?').slice(0, 1).toUpperCase()}
                </div>
              </>
            ) : (
              <>
                {showAvatar && (
                  <div className="chat-msg-avatar" aria-hidden>
                    <BianqueMark size={20} plain />
                  </div>
                )}
                <div className="chat-msg-body">{p.content}</div>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
