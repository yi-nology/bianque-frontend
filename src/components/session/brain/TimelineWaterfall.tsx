// 故障时间线瀑布轴（自 BrainView.tsx 拆出，行为逐字；批次二百三十一）：scrubber
// 上方的墙钟瀑布图。行=环节章回（长度=时长占比、色=状态）、琥珀横带=审批等待 span、
// 红竖线+顶部旗=链节时刻（判据与脑图红线单源 chainHit）、底部=事件密度带、游标=
// 回放当前事件。点击/拖拽=时间→cutoff 反查联动回放轴。模型纯派生
// runtime/projections/waterfall.ts，这里只画不算。
import { useRef } from 'react';
import { STATUS_COLORS } from '../../../runtime/projections/brain';
import {
  WF_DENSITY_BUCKETS,
  fmtDur,
  timeTicks,
  utcHMS,
  type WaterfallModel,
} from '../../../runtime/projections/waterfall';
import { statusColor } from './anatomy';

const WF_W = 760;
const WF_PADL = 108; // 行标签列
const WF_PADR = 12;
const WF_INNER = WF_W - WF_PADL - WF_PADR;
const WF_AXIS_H = 14;
const WF_LANE_H = 15;
const WF_APPR_H = 14;
const WF_DENS_H = 12;

export function TimelineWaterfall({ model, playMs, onSeekMs }: { model: WaterfallModel; playMs: number; onSeekMs: (ms: number) => void }) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const span = Math.max(1, model.t1 - model.t0);
  const xOf = (ms: number) => WF_PADL + ((ms - model.t0) / span) * WF_INNER;
  const lanesH = model.lanes.length * WF_LANE_H;
  const yAppr = WF_AXIS_H + lanesH + 3;
  const yDens = yAppr + (model.approvals.length ? WF_APPR_H + 3 : 0);
  const H = yDens + WF_DENS_H + 4;
  const ticks = timeTicks(model.t0, model.t1);

  // 点击/拖拽定位：px→viewBox→时刻→cutoff（与 scrubber 同一条回放轴，非第二套时钟）
  const seekAt = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const vx = ((clientX - rect.left) / rect.width) * WF_W;
    onSeekMs(model.t0 + ((vx - WF_PADL) / WF_INNER) * span);
  };
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as Element).closest('[data-lane]')) return; // 行点击=跳章首，自有语义
    seekAt(e.clientX);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.buttons & 1) seekAt(e.clientX);
  };

  return (
    <div style={{ flex: 'none' }}>
      <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 2 }}>
        故障时间线 · 全程 {fmtDur(model.t1 - model.t0)} · {model.lanesTotal} 章
        {model.marks.length > 0 && <span style={{ color: STATUS_COLORS.error }}> · 链节 {model.marks.length}</span>}
        {model.pendingApprovals > 0 && <span style={{ color: STATUS_COLORS.waiting }}> · 审批未决 {model.pendingApprovals}</span>}
        <span style={{ opacity: 0.7 }}> · 点击定位回放</span>
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${WF_W} ${H}`}
        width="100%"
        style={{ display: 'block', cursor: 'crosshair', background: 'var(--chart-bg)', borderRadius: 6 }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        role="img"
        aria-label="故障时间线：环节/审批/链节的墙钟瀑布轴，点击定位回放"
      >
        {/* 密度带（全窗事件在时间轴上的疏密——「卡住的空洞」与「刷屏的尖峰」一眼分开） */}
        {model.density.map((d, i) => (
          <rect
            key={i}
            x={WF_PADL + (i / WF_DENSITY_BUCKETS) * WF_INNER}
            y={yDens}
            width={Math.max(1.2, WF_INNER / WF_DENSITY_BUCKETS - 0.6)}
            height={WF_DENS_H}
            fill="var(--text-secondary)"
            opacity={0.12 + 0.5 * d}
          />
        ))}
        {/* 刻度竖线+时刻标 */}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={xOf(t)} x2={xOf(t)} y1={WF_AXIS_H - 2} y2={yDens} stroke="var(--grid-line, rgba(127,127,127,0.18))" strokeWidth={1} />
            <text x={xOf(t)} y={9} textAnchor="middle" fontSize={9} fill="var(--text-secondary)" className="mono">
              {utcHMS(t)}
            </text>
          </g>
        ))}
        {/* 审批等待带（琥珀 span） */}
        {model.approvals.length > 0 && (
          <>
            <text x={WF_PADL - 6} y={yAppr + 10} textAnchor="end" fontSize={9} fill="var(--text-secondary)">
              审批等待
            </text>
            {model.approvals.map((a, i) => (
              <rect
                key={i}
                x={xOf(a.startMs)}
                y={yAppr + 2}
                width={Math.max(2, xOf(a.endMs) - xOf(a.startMs))}
                height={WF_APPR_H - 4}
                rx={2}
                fill={STATUS_COLORS.waiting}
                opacity={a.pending ? 0.95 : 0.55}
              >
                <title>
                  {`审批 ${a.pending ? '未决' : '已裁'} · 等待 ${fmtDur(a.waitMs)}${a.riskLevel ? ` · ${a.riskLevel}` : ''}`}
                </title>
              </rect>
            ))}
          </>
        )}
        {/* 链节旗标（红竖线+顶部旗标；判据与脑图红线单源） */}
        {model.marks.map((m, i) => (
          <g key={i} pointerEvents="none">
            <line x1={xOf(m.timeMs)} x2={xOf(m.timeMs)} y1={WF_AXIS_H} y2={yDens} stroke={STATUS_COLORS.error} strokeWidth={1.2} opacity={0.55} strokeDasharray="3 3" />
            <path d={`M ${xOf(m.timeMs) - 4} ${WF_AXIS_H - 3} h 8 l -4 6 z`} fill={STATUS_COLORS.error}>
              <title>{`${utcHMS(m.timeMs)} ${m.label}`}</title>
            </path>
          </g>
        ))}
        {/* 环节行（点击=跳该章首事件；回放游标所在行高亮——「现在讲到哪一章」一眼定位） */}
        {model.lanes.map((l, i) => {
          const y = WF_AXIS_H + i * WF_LANE_H;
          const color = statusColor(l.status);
          const isCur = Number.isFinite(playMs) && playMs >= l.startMs && playMs <= l.endMs;
          return (
            <g
              key={l.stepId}
              data-lane={l.stepId}
              style={{ cursor: 'pointer' }}
              onClick={() => onSeekMs(l.startMs)}
            >
              <text x={WF_PADL - 6} y={y + 11} textAnchor="end" fontSize={9} fontWeight={isCur ? 700 : 400} fill={isCur ? 'var(--fn-color-brand)' : 'var(--text-secondary)'}>
                {l.slug.split('/').pop()}
              </text>
              <rect
                x={xOf(l.startMs)}
                y={y + 3}
                width={Math.max(2, xOf(l.endMs) - xOf(l.startMs))}
                height={WF_LANE_H - 6}
                rx={3}
                fill={color}
                opacity={isCur ? 1 : 0.82}
                stroke={isCur ? 'var(--fn-color-brand)' : 'none'}
                strokeWidth={isCur ? 1.6 : 0}
              >
                <title>{`${l.slug} · ${l.status || '—'} · ${fmtDur(l.endMs - l.startMs)} · ${l.count} 事件${l.anomaly ? ' · 含链节' : ''}`}</title>
              </rect>
              {l.anomaly && (
                <circle cx={xOf(l.endMs)} cy={y + (WF_LANE_H - 6) / 2 + 3} r={2.6} fill={STATUS_COLORS.error} stroke="var(--fn-color-on-brand)" strokeWidth={0.8}>
                  <title>链节落在此环节</title>
                </circle>
              )}
            </g>
          );
        })}
        {/* 回放游标：当前事件时刻（与 scrubber 双向联动——拖下面的滑杆这条会跟着走） */}
        {Number.isFinite(playMs) && playMs >= model.t0 && playMs <= model.t1 && (
          <line x1={xOf(playMs)} x2={xOf(playMs)} y1={2} y2={H - 2} stroke="var(--fn-color-brand)" strokeWidth={1.4} opacity={0.9} pointerEvents="none" />
        )}
        {model.lanesTotal > model.lanes.length && (
          <text x={WF_W - WF_PADR} y={yDens + WF_DENS_H} textAnchor="end" fontSize={9} fill="var(--text-secondary)">
            其余 {model.lanesTotal - model.lanes.length} 章未画
          </text>
        )}
      </svg>
    </div>
  );
}