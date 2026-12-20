// 执行过程观测流：思考气泡 / 中间答复 / 工具调用与返回 / 执行命令终端块。
// 由 StepNode（单步骤）与 SpecialistGroup（专家组合并流）共用。
// RoundFeed 是 DeepSeek 式"LLM 轮次"视图（思考→工具→答复为一轮），StepNode 专用。
// 行组件带值相等 memo：每条 SSE 事件都会全量重建时间线 VM（行对象引用全变），
// 按字段值比较跳过未变行——高频观测流下这是长会话渲染卡顿的主要缓解。
// 展示层对齐 LoopForge 活动面（activityFace/activityTarget/activityGroupSummary）：
// 工具调用行显示人话动作（正在搜索/已读取/已运行）+ 目标摘要 + 原始工具名；相邻聚组
// 组头给折叠摘要（已搜索代码、读取文件）；live 时未回填结果的调用走进行时态。
// 活动聚组行为对齐 LoopForge ActivityGroup：运行中的组自动展开列步骤、完成后自动折叠；
// 失败工具调用（toolFailJSON 等）行标「执行失败」、组头计失败数、折叠后失败行仍可见。
import { lazy, memo, Suspense, useEffect, useMemo, useState } from 'react';
import { Popover, Tag, Tooltip, Typography } from 'antd';
import {
  ApartmentOutlined,
  BulbOutlined,
  CodeOutlined,
  EditOutlined,
  GlobalOutlined,
  MessageOutlined,
  PictureOutlined,
  ReadOutlined,
  SafetyCertificateOutlined,
  ScheduleOutlined,
  SearchOutlined,
  TeamOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import type { ObservationVM, RoundVM, UsageDigest } from '../../types/domain';
import { buildRounds } from '../../runtime/projections/observationRounds';
import { formatTokens } from '../../utils/usage';
import {
  activityFace,
  activityGroupKind,
  activityGroupSummary,
  activityLabel,
  activityTarget,
  type ActivityKind,
} from '../../utils/activityFace';
import { SpillViewer } from './SpillViewer';
import { ChartBlock } from '../charts/ChartBlock';
import { normalizeCharts } from '../../utils/charts';
import { ArgsPre, OutputPre } from './toolCards/parts';
import { resolveToolCard } from './toolCards/registry';
import { JsonCard } from './toolCards/JsonCard';
import { classifyToolOutput, toolResultFailed } from '../../utils/toolResultDisplay';
import type { ToolCallObs } from './toolCards/cards';

// Markdown 渲染（与报告卡共用同一懒加载 chunk，不新增包体）：ObsBubble 展开态才挂载——
// 中间答复/思考常含命令、JSON、列表，纯文本展开后代码块与结构全糊成一行。
const Markdown = lazy(() => import('./Markdown'));

// 思考/答复气泡的色调对（容器左边框+底色成对出现，单源防漂移）。
const BUBBLE_TONE = {
  thought: { border: 'var(--fn-color-brand)', bg: 'color-mix(in srgb, var(--fn-color-brand) 6%, transparent)' },
  reply: { border: 'var(--chart-c1)', bg: 'rgba(63,185,80,0.06)' },
} as const;

// ObsBubble 思考/中间答复气泡单源：容器样式 + N 行展开收起段落（三处消费的复制面）。
// 头部内容各视图语义各异（行内「agent·思考」标签 / agent+轮次+时钟的流式头），由调用方
// 以 icon+header 注入；muted=思考（斜体弱化），中间答复正色；rows=收起态行数
// （对标 ZCode reasoning 一行式：思考在观测流里默认收一行，专读思考流仍 6 行）。
// 展示层升级批次：折叠态保持纯文本（ellipsis 测量前提），展开态切 Markdown 渲染
// （受控 expanded——antd 收起按钮仍在，切回时恢复纯文本省渲染）。
export function ObsBubble({ tone, icon, header, text, muted, rows = 6, defaultExpanded = false }: {
  tone: keyof typeof BUBBLE_TONE;
  icon: React.ReactNode;
  header: React.ReactNode;
  text: string;
  muted?: boolean;
  rows?: number;
  defaultExpanded?: boolean; // 初始即展开（测试/深链用；日常交互走 antd 溢出检测的展开钮）
}) {
  const t = BUBBLE_TONE[tone];
  const [expanded, setExpanded] = useState(defaultExpanded);
  return (
    <div style={{ borderLeft: `3px solid ${t.border}`, padding: '4px 10px', background: t.bg, borderRadius: 4 }}>
      <Typography.Text type="secondary" style={{ fontSize: 11 }}>
        {icon}
        {header}
      </Typography.Text>
      <Typography.Paragraph
        italic={muted && !expanded}
        type={muted ? 'secondary' : undefined}
        style={{ marginBottom: 0, fontSize: 12, whiteSpace: expanded ? 'normal' : 'pre-wrap' }}
        ellipsis={{
          rows,
          expandable: 'collapsible',
          expanded,
          onExpand: (_e, info) => setExpanded(info.expanded),
          symbol: (e) => (e ? '收起' : '展开'),
        }}
      >
        {expanded ? (
          // report-md 复用报告卡的全部 markdown 样式（代码块/表格/列表），obs-md 收字号
          <div className="report-md obs-md">
            <Suspense fallback={text}>
              <Markdown text={text} />
            </Suspense>
          </div>
        ) : (
          text
        )}
      </Typography.Paragraph>
    </div>
  );
}

function ThoughtRow({ obs }: { obs: Extract<ObservationVM, { type: 'thought' }> }) {
  return (
    <ObsBubble
      tone="thought"
      icon={<BulbOutlined style={{ marginRight: 4 }} />}
      header={<>{obs.agent ? `${obs.agent} · ` : ''}思考</>}
      text={obs.text}
      muted
      rows={1}
    />
  );
}

function ReplyRow({ obs }: { obs: Extract<ObservationVM, { type: 'reply' }> }) {
  return (
    <ObsBubble
      tone="reply"
      icon={<MessageOutlined style={{ marginRight: 4 }} />}
      header={<>{obs.agent ? `${obs.agent} · ` : ''}中间答复</>}
      text={obs.text}
    />
  );
}

// 工具结果图表块（批六七四：render/charts.yaml 确定性映射的事件面出口）：
// wire 形状经 normalizeCharts 归一后复用报告同款 ChartBlock；单图纵排、多图两列网格。
export function ToolCharts({ charts }: { charts?: unknown[] }) {
  const specs = normalizeCharts(charts);
  if (specs.length === 0) return null;
  return (
    <div
      style={{
        marginTop: 4,
        display: 'grid',
        gridTemplateColumns: specs.length > 1 ? 'repeat(auto-fit, minmax(280px, 1fr))' : '1fr',
        gap: 8,
      }}
    >
      {specs.map((spec, i) => (
        <ChartBlock key={i} spec={spec} />
      ))}
    </div>
  );
}

// 活动面图标：与 LoopForge Step 同款按动作 kind 分型（命令/读取/编辑/搜索/浏览/委派…），
// 一眼区分行的性质而不是所有工具一个扳手。
function ActivityIcon({ kind, style }: { kind: ActivityKind; style?: React.CSSProperties }) {
  switch (kind) {
    case 'command':
    case 'program':
      return <CodeOutlined style={style} />;
    case 'read':
    case 'skill':
      return <ReadOutlined style={style} />;
    case 'edit':
      return <EditOutlined style={style} />;
    case 'search':
      return <SearchOutlined style={style} />;
    case 'web':
      return <GlobalOutlined style={style} />;
    case 'role':
      return <TeamOutlined style={style} />;
    case 'plan':
      return <ScheduleOutlined style={style} />;
    case 'workflow':
      return <ApartmentOutlined style={style} />;
    case 'verify':
      return <SafetyCertificateOutlined style={style} />;
    case 'image':
      return <PictureOutlined style={style} />;
    default:
      return <ToolOutlined style={style} />;
  }
}

// 目标摘要（文件名/命令首行/查询词）单行省略，完整值走 title 兜底。
const ACTIVITY_TARGET_STYLE: React.CSSProperties = {
  color: 'var(--text-secondary)',
  marginLeft: 6,
  maxWidth: 360,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  display: 'inline-block',
  verticalAlign: 'bottom',
};

function ToolCallRow({ obs, pending, failed }: { obs: ToolCallObs; pending?: boolean; failed?: boolean }) {
  const card = resolveToolCard(obs.tool);
  if (card.Call && (!card.callWhen || card.callWhen(obs))) {
    const Call = card.Call;
    return (
      <div>
        {failed && (
          <Typography.Text type="danger" className="mono" style={{ fontSize: 11, display: 'inline-block' }}>
            ✘ 执行失败
          </Typography.Text>
        )}
        <Call obs={obs} />
      </div>
    );
  }
  const face = activityFace(obs.tool);
  const target = activityTarget(obs.tool, obs.args);
  const label = failed ? '执行失败' : pending ? face.busy : face.done;
  const tone = failed ? 'var(--fn-color-danger)' : 'var(--fn-color-brand)';
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <Typography.Text className="mono" style={{ fontSize: 12 }}>
          <ActivityIcon kind={face.kind} style={{ color: tone, marginRight: 4 }} />
          <span style={failed ? { color: 'var(--fn-color-danger)' } : undefined}>{label}</span>
          {target && (
            <span className="mono" title={target} style={ACTIVITY_TARGET_STYLE}>
              {target}
            </span>
          )}
        </Typography.Text>
        <Typography.Text type="secondary" style={{ fontSize: 11 }}>
          <span className="mono">{obs.tool || 'tool'}</span>
          {obs.agent && <span> · {obs.agent}</span>}
        </Typography.Text>
      </div>
      {obs.args && <ArgsPre args={obs.args} />}
    </div>
  );
}

function ToolResultRow({ obs }: { obs: Extract<ObservationVM, { type: 'tool-result' }> }) {
  const [viewerOpen, setViewerOpen] = useState(false);
  if (!obs.output) return null;
  const failed = toolResultFailed(obs.output);
  return (
    <div>
      <Typography.Text type={failed ? 'danger' : 'secondary'} className="mono" style={{ fontSize: 11 }}>
        ↳ {obs.tool || 'result'}
        {obs.latencyMs !== undefined && Number.isFinite(obs.latencyMs) && obs.latencyMs >= 0 && (
          <span> · {formatLatency(obs.latencyMs)}</span>
        )}
      </Typography.Text>
      {(() => {
        const { ResultAdorn } = resolveToolCard(obs.tool);
        return ResultAdorn ? <ResultAdorn obs={obs} /> : null;
      })()}
      <ToolCharts charts={obs.charts} />
      {obs.spillTruncated && (
        // 溢出徽标（批次二百九十一，dsh spill 面消费端）：解释输出中段省略号从何而来；
        // 有定位符=read_spill 检索闭环在位（模型可自助取回），无定位符=存量落盘路径形态。
        // 取回面（批三百零一）：徽标点开控制台分页取回（与 read_spill 同净化/分页判据）。
        <Tooltip
          title={
            obs.spillLocator
              ? `输出超预算被截断：全文已存档（spill:${obs.spillLocator}），点击取回原文；模型亦可用 read_spill 分页取回`
              : '输出超预算被截断：全文已落盘服务器存档（截断提示含路径），中段为省略形态'
          }
        >
          <Tag
            color={obs.spillLocator ? 'blue' : 'default'}
            style={{ fontSize: 10, lineHeight: '14px', marginInlineStart: 6, padding: '0 4px', cursor: obs.spillLocator ? 'pointer' : undefined }}
            {...(obs.spillLocator
              ? { role: 'button', 'aria-label': '查看溢出存档', onClick: () => setViewerOpen(true) }
              : {})}
          >
            {obs.spillLocator ? '已存档' : '已截断'}
          </Tag>
        </Tooltip>
      )}
      {obs.spillLocator && <SpillViewer locator={obs.spillLocator} open={viewerOpen} onClose={() => setViewerOpen(false)} />}
      {(() => {
        const { ResultBody, resultWhen } = resolveToolCard(obs.tool);
        if (ResultBody && (!resultWhen || resultWhen(obs))) {
          const Body = ResultBody;
          return <div style={{ marginTop: 4 }}><Body obs={obs} /></div>;
        }
        return classifyToolOutput(obs.output) === 'json' ? <JsonCard text={obs.output} /> : <OutputPre text={obs.output} />;
      })()}
    </div>
  );
}

function ExecutionRow({ obs }: { obs: Extract<ObservationVM, { type: 'execution' }> }) {
  return (
    <div style={{ background: 'var(--bg-terminal)', border: '1px solid var(--border)', borderRadius: 6, padding: '6px 10px' }}>
      <div className="mono" style={{ fontSize: 12 }}>
        <CodeOutlined style={{ color: 'var(--chart-c1)', marginRight: 6 }} />
        <span style={{ color: 'var(--chart-c1)' }}>$</span> {obs.cmd}
        {obs.host && (
          <span style={{ color: 'var(--fn-color-warning-text)' }}> @ {obs.host}</span>
        )}
        {obs.seq > 0 && <span style={{ color: 'var(--text-secondary)' }}> · 第 {obs.seq} 步</span>}
      </div>
      {obs.output && <OutputPre text={obs.output} />}
      {obs.error && (
        <Typography.Text type="danger" style={{ fontSize: 11 }}>
          ✘ {obs.error}
        </Typography.Text>
      )}
    </div>
  );
}

function ObservationRow({ obs, pending, failed }: { obs: ObservationVM; pending?: boolean; failed?: boolean }) {
  switch (obs.type) {
    case 'thought':
      return <ThoughtRow obs={obs} />;
    case 'reply':
      return <ReplyRow obs={obs} />;
    case 'tool-call':
      return <ToolCallRow obs={obs} pending={pending} failed={failed} />;
    case 'tool-result':
      return <ToolResultRow obs={obs} />;
    case 'execution':
      return <ExecutionRow obs={obs} />;
  }
}

// 值相等判定：VM 每次重建引用全变，按展示字段的值比较才能真正跳过未变行。
export function obsEqual(x: ObservationVM, y: ObservationVM): boolean {
  if (x.type !== y.type) return false;
  switch (x.type) {
    case 'thought':
    case 'reply':
      return y.type === x.type && x.text === y.text && x.iteration === y.iteration;
    case 'tool-call':
      return y.type === x.type && x.tool === y.tool && x.args === y.args && x.callId === y.callId;
    case 'tool-result':
      return (
        y.type === x.type && x.output === y.output && x.callId === y.callId &&
        JSON.stringify(x.charts ?? null) === JSON.stringify(y.charts ?? null)
      );
    case 'execution':
      return (
        y.type === x.type && x.seq === y.seq && x.cmd === y.cmd &&
        x.output === y.output && x.error === y.error && x.host === y.host
      );
  }
  return false;
}

const ObservationRowMemo = memo(
  ObservationRow,
  (a, b) => !!a.pending === !!b.pending && !!a.failed === !!b.failed && obsEqual(a.obs, b.obs),
);

// 观测行入场：SSE 新行挂载时淡入一次（历史回放首次渲染整批淡入，250ms 内完成不拖沓）。
function FadeRow({ children }: { children: React.ReactNode }) {
  return <div className="fade-up">{children}</div>;
}

// 相邻工具调用聚组（对标 ZCode「相邻同类 ≥2 才升级父分组」）：连续 tool-call（含配对
// tool-result）≥2 折成一组；组头运行感=最新工具名换条淡入（轮播-lite，无需队列）。
// 单次调用保持原样——不制造只有一个孩子的「组」。
// 观测项身份：tool-call/tool-result 才有 callId（thought/reply/execution 无）——
// 稳定 key 取值统一走本守卫，消费面不再各自收窄。
const callIdOf = (o?: ObservationVM): string | undefined => (o && 'callId' in o ? o.callId : undefined);

function pairFailed(p: { result?: ObservationVM }): boolean {
  return p.result?.type === 'tool-result' && toolResultFailed(p.result.output);
}

function ToolGroup({ pairs, live }: { pairs: { call: ObservationVM; result?: ObservationVM }[]; live?: boolean }) {
  const active = !!live && pairs[pairs.length - 1].result === undefined;
  // LoopForge ActivityGroup：活动轮（live 且最新调用未回填）自动展开循序展示，
  // 完成即自动折叠成摘要行（用户仍可手动开合；active 翻转时才重置）。
  const [open, setOpen] = useState(active);
  useEffect(() => {
    setOpen(active);
  }, [active]);
  const latest = pairs[pairs.length - 1].call as Extract<ObservationVM, { type: 'tool-call' }>;
  const tools = pairs.map((p) => (p.call as Extract<ObservationVM, { type: 'tool-call' }>).tool);
  const summary = activityGroupSummary(tools, { active });
  const kind = activityGroupKind(tools);
  const failedPairs = pairs.filter(pairFailed);
  const failedCount = failedPairs.length;
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 6, padding: '6px 10px' }}>
      <div
        style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', userSelect: 'none' }}
        onClick={() => setOpen((o) => !o)}
      >
        <ActivityIcon kind={kind} style={{ color: 'var(--fn-color-brand)', fontSize: 12 }} />
        <Typography.Text style={{ fontSize: 12 }}>
          工具调用 ×{pairs.length}
        </Typography.Text>
        {/* 类 Codex 折叠摘要：按动作去重（已搜索代码、读取文件 / 正在进行时） */}
        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{summary}</span>
        {failedCount > 0 && (
          <span style={{ fontSize: 11, color: 'var(--fn-color-danger)' }}>{failedCount} 次失败</span>
        )}
        {/* 最新工具换条：key 变化触发淡入（fade-up 复用），不打扰已读内容 */}
        <span key={latest.tool} className="fade-up" style={{ fontSize: 12, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          最新 {latest.tool}
        </span>
        <Typography.Text type="secondary" style={{ fontSize: 11, marginLeft: 'auto' }}>
          {open ? '收起' : '展开'}
        </Typography.Text>
      </div>
      {open ? (
        <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {pairs.map((p, i) => (
            // 行键=工具调用 callId（服务端事件原生唯一 ID）；旧事件缺 callId 才退位置
            <FadeRow key={callIdOf(p.call) ?? `pair-${i}`}>
              <ObservationRowMemo
                obs={p.call}
                pending={!!live && p.result === undefined}
                failed={pairFailed(p)}
              />
              {p.result && (
                <div style={{ marginTop: 4 }}>
                  <ObservationRowMemo obs={p.result} />
                </div>
              )}
            </FadeRow>
          ))}
        </div>
      ) : failedCount > 0 ? (
        // 折叠态失败步骤不被藏掉（LoopForge「Failed steps stay visible under the fold」）
        <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {failedPairs.map((p, i) => (
            <FadeRow key={callIdOf(p.call) ?? `fail-${i}`}>
              <ObservationRowMemo obs={p.call} pending={false} failed />
              {p.result && (
                <div style={{ marginTop: 4 }}>
                  <ObservationRowMemo obs={p.result} />
                </div>
              )}
            </FadeRow>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// 聚组扫描：tool-call 开run，配对 result（callId）归入当前对；连续 ≥2 对成组，否则散排。
function groupObservations(items: ObservationVM[], live = false): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let run: { call: ObservationVM; result?: ObservationVM }[] = [];
  const flushRun = (): void => {
    if (run.length >= 2) {
      // 组键=组内首调用 callId（无则位置兜底）：同一事件流重投影时组身份不随序号漂移。
      out.push(<ToolGroup key={`tg-${callIdOf(run[0]?.call) ?? out.length}`} pairs={run} live={live} />);
    } else {
      run.forEach((p) => {
        out.push(
          <FadeRow key={`t-${out.length}`}>
            <ObservationRowMemo obs={p.call} pending={live && p.result === undefined} failed={pairFailed(p)} />
            {p.result && (
              <div style={{ marginTop: 4 }}>
                <ObservationRowMemo obs={p.result} />
              </div>
            )}
          </FadeRow>,
        );
      });
    }
    run = [];
  };
  for (const o of items) {
    if (o.type === 'tool-call') {
      run.push({ call: o });
      continue;
    }
    if (o.type === 'tool-result' && run.length > 0) {
      const pending = run[run.length - 1];
      if (pending.result === undefined) {
        pending.result = o;
        continue;
      }
    }
    flushRun();
    out.push(
      <FadeRow key={`o-${out.length}`}>
        <ObservationRowMemo obs={o} />
      </FadeRow>,
    );
  }
  flushRun();
  return out;
}

export function ObservationFeed({ items, live = false }: { items: ObservationVM[]; live?: boolean }) {
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>{groupObservations(items, live)}</div>;
}

// ── 轮次视图（DeepSeek 思维链形态）：思考 → 工具调用/返回 → 中间答复 为一轮 ──

function formatLatency(ms?: number): string | null {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return null;
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

// 轮次统计信息弹层（LoopForge MessageInfo 对齐）：轮头只露一行摘要，点开看
// 输入/输出/缓存/推理/调用次数/成本 + 未配价提示（数据源=llm_usage 按 iteration 累加）。
function RoundUsageInfo({ iteration, usage }: { iteration: number; usage: UsageDigest }) {
  const total = usage.prompt + usage.completion;
  const row = (label: string, value: string, warn = false) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, color: warn ? 'var(--fn-color-warning-text)' : undefined }}>
      <span style={{ color: 'var(--text-secondary)' }}>{label}</span>
      <span>{value}</span>
    </div>
  );
  const detail = (
    <div className="mono" style={{ minWidth: 190, display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11 }}>
      {row('总 Tokens', total.toLocaleString())}
      {row('输入', usage.prompt.toLocaleString())}
      {row('输出', usage.completion.toLocaleString())}
      {usage.cached !== undefined && usage.cached > 0 && row('缓存命中', usage.cached.toLocaleString())}
      {usage.reasoning !== undefined && usage.reasoning > 0 && row('推理', usage.reasoning.toLocaleString())}
      {row('LLM 调用', `${usage.calls} 次`)}
      {usage.costUsd !== undefined && usage.costUsd > 0 && row('成本', `≈$${usage.costUsd.toFixed(4)}`)}
      {(usage.unpricedCalls ?? 0) > 0 && row('未配价', `${usage.unpricedCalls} 次调用`, true)}
    </div>
  );
  return (
    <Popover trigger="click" placement="bottomLeft" title={<span style={{ fontSize: 12 }}>第 {iteration} 轮统计信息</span>} content={detail}>
      <Typography.Text type="secondary" style={{ fontSize: 11, cursor: 'pointer' }} className="mono">
        {formatTokens(usage.prompt)}+{formatTokens(usage.completion)} tok
        {usage.costUsd !== undefined && usage.costUsd > 0 && ` · ≈$${usage.costUsd.toFixed(4)}`}
      </Typography.Text>
    </Popover>
  );
}

function RoundBlock({ round, live }: { round: RoundVM; live?: boolean }) {
  const failedCount = round.calls.filter((c) => c.output !== undefined && toolResultFailed(c.output)).length;
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 6, padding: '8px 10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: round.thought || round.calls.length > 0 || round.reply ? 6 : 0 }}>
        <Typography.Text type="secondary" style={{ fontSize: 11 }}>
          第 {round.iteration} 轮
        </Typography.Text>
        {round.calls.length > 0 && (
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>
            <ToolOutlined style={{ marginRight: 2 }} />
            {round.calls.length} 次工具
          </Typography.Text>
        )}
        {round.calls.length > 0 && (
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>
            {activityGroupSummary(round.calls.map((c) => c.tool), {
              active: !!live && round.calls.some((c) => c.output === undefined),
            })}
          </Typography.Text>
        )}
        {failedCount > 0 && (
          <Typography.Text type="danger" style={{ fontSize: 11 }}>
            {failedCount} 次失败
          </Typography.Text>
        )}
        {round.usage && <RoundUsageInfo iteration={round.iteration} usage={round.usage} />}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {round.thought && <ThoughtRow obs={{ type: 'thought', agent: '', text: round.thought }} />}
        {round.calls.map((c, i) => {
          const callObs = { type: 'tool-call', agent: '', tool: c.tool, args: c.args ?? '' } as ToolCallObs;
          const card = resolveToolCard(c.tool);
          const CallCard = card.Call && (!card.callWhen || card.callWhen(callObs)) ? card.Call : null;
          const face = activityFace(c.tool);
          // 专用调用卡（exec 终端/技能行/程序卡）自带目标展示，不再重复行内目标
          const target = CallCard ? '' : activityTarget(c.tool, c.args);
          const pending = !!live && c.output === undefined;
          const failed = c.output !== undefined && toolResultFailed(c.output);
          const label = failed ? '执行失败' : activityLabel(c.tool, { pending, latencyMs: c.latencyMs });
          const tone = failed ? 'var(--fn-color-danger)' : 'var(--fn-color-brand)';
          return (
            <div key={c.callId ?? `call-${i}`}>
              <Typography.Text className="mono" style={{ fontSize: 12 }}>
                <ActivityIcon kind={face.kind} style={{ color: tone, marginRight: 4 }} />
                <span style={failed ? { color: 'var(--fn-color-danger)' } : undefined}>{label}</span>
                {target && (
                  <span className="mono" title={target} style={ACTIVITY_TARGET_STYLE}>
                    {target}
                  </span>
                )}
                <span className="mono" style={{ color: 'var(--text-secondary)', fontSize: 11, marginLeft: 6 }}>
                  {c.tool}
                </span>
                {c.latencyMs !== undefined && (
                  <span style={{ color: 'var(--text-secondary)', fontSize: 11 }}> · {formatLatency(c.latencyMs)}</span>
                )}
              </Typography.Text>
              {CallCard ? <CallCard obs={callObs} /> : c.args ? <ArgsPre args={c.args} /> : null}
              {c.output && (
                classifyToolOutput(c.output) === 'json' ? <JsonCard text={c.output} /> : <OutputPre text={c.output} />
              )}
              <ToolCharts charts={c.charts} />
            </div>
          );
        })}
        {round.reply && <ReplyRow obs={{ type: 'reply', agent: '', text: round.reply }} />}
      </div>
    </div>
  );
}

export function RoundFeed({
  items,
  roundUsage,
  live = false,
}: {
  items: ObservationVM[];
  roundUsage?: Record<number, UsageDigest>;
  live?: boolean;
}) {
  const { rounds, others } = useMemo(() => buildRounds(items, roundUsage), [items, roundUsage]);
  if (rounds.length === 0) {
    // 无轮次语义（纯执行器观测/老事件）：退回平铺流
    return <ObservationFeed items={items} live={live} />;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {rounds.map((r) => (
        <RoundBlock key={r.iteration} round={r} live={live} />
      ))}
      {others.length > 0 && <ObservationFeed items={others} live={live} />}
    </div>
  );
}
