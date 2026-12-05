// 矢状面脑图渲染层（自 BrainView.tsx 拆出，行为逐字）：脑形剪影 + 通路族谱 +
// 病灶链红线 + 当前事件涟漪 + 九脑区（光晕/状态外环/标签/基线偏差徽标）。
// 只画不算：所有派生（activities/states/radii/burn/chain）由主组件与投影层提供；
// 交互回调（选区/缩放平移）回传主组件，渲染层不持有业务状态。
import type { Dispatch, RefObject, SetStateAction } from 'react';
import {
  baselineDelta,
  eventCardText,
  GROUP_COLORS,
  REGION_DEFS,
  STATUS_COLORS,
  type BrainRegion,
  type FailureChain,
  type PathwayState,
  type RegionActivity,
  type RegionState,
} from '../../../runtime/projections/brain';
import type { WireEvent } from '../../../types/domain';
import { formatTokens } from '../../../utils/usage';
import {
  BRAIN_CEREBELLUM,
  BRAIN_CEREB_GROOVES,
  BRAIN_GROOVES,
  BRAIN_MAIN,
  BRAIN_STEM,
} from './anatomy';
import { ChainLine, PathwayLine } from './BrainLines';

export interface BrainViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BrainMapProps {
  svgRef: RefObject<SVGSVGElement | null>;
  view: BrainViewBox;
  setView: Dispatch<SetStateAction<BrainViewBox>>;
  panning: boolean;
  onPanStart: (e: React.PointerEvent<SVGSVGElement>) => void;
  onPanMove: (e: React.PointerEvent<SVGSVGElement>) => void;
  onPanEnd: () => void;
  pathways: PathwayState[];
  activities: RegionActivity[];
  radii: Map<string, number>;
  chain: FailureChain | null;
  chainActive: boolean;
  currentRegion: BrainRegion | null;
  current: WireEvent | undefined;
  selected: string | null;
  states: Record<string, RegionState>;
  metric: 'events' | 'tokens';
  burn: number[];
  maxBurn: number;
  baselineOn: boolean;
  baselineMean: number[] | null;
  mappedTotal: number;
  onSelect: (key: string | null) => void;
}

export function BrainMap(props: BrainMapProps) {
  const {
    svgRef, view, setView, panning, onPanStart, onPanMove, onPanEnd,
    pathways, activities, radii, chain, chainActive, currentRegion, current, selected,
    states, metric, burn, maxBurn, baselineOn, baselineMean, mappedTotal, onSelect,
  } = props;

  return (
    <svg
      ref={svgRef}
      viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
      onPointerDown={onPanStart}
      onPointerMove={onPanMove}
      onPointerUp={onPanEnd}
      onPointerLeave={onPanEnd}
      onDoubleClick={() => setView({ x: 0, y: 0, w: 720, h: 400 })}
      style={{ flex: 1, minHeight: 0, background: 'var(--chart-bg)', borderRadius: 8, cursor: panning ? 'grabbing' : 'default' }}
      role="img"
      aria-label="诊断大脑脑图（ctrl+滚轮缩放，背景拖拽平移，双击复位）"
    >
      <defs>
        {/* 病灶链方向箭头（二百三十一）：markerUnits=userSpaceOnUse 不随线宽缩放 */}
        <marker id="bq-chain-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto" markerUnits="userSpaceOnUse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill={STATUS_COLORS.error} />
        </marker>
      </defs>
      {/* 脑形剪影：大脑主体+独立小脑+斜出脑干+脑沟装饰线（批次一百五十六形象化——区在脑中） */}
      <path d={BRAIN_MAIN} fill="rgba(127,127,127,0.05)" stroke="var(--border)" strokeWidth={1.6} />
      <path d={BRAIN_CEREBELLUM} fill="rgba(127,127,127,0.05)" stroke="var(--border)" strokeWidth={1.6} />
      <path d={BRAIN_STEM} fill="rgba(127,127,127,0.05)" stroke="var(--border)" strokeWidth={1.6} />
      <path d={BRAIN_GROOVES} fill="none" stroke="rgba(127,127,127,0.22)" strokeWidth={1.2} />
      <path d={BRAIN_CEREB_GROOVES} fill="none" stroke="rgba(127,127,127,0.22)" strokeWidth={1.2} />
      {/* 调度通路族谱（二百三十一治理后）：只画窗内有流量的通路，贝塞尔贴圆缘 */}
      {pathways.map((pw) => (
        <PathwayLine key={pw.pathway.key} pw={pw} activities={activities} radii={radii} />
      ))}
      {/* 病灶链红线（批次二百二十二；二百三十一逐跳有向曲线段+箭头+hop 序号）：
          失败传导路径按窗内时序连病灶区，非病灶区压暗——「怎么传到死的」有向可读 */}
      {chainActive && chain && <ChainLine chain={chain} activities={activities} radii={radii} />}
      {/* 当前事件涟漪：回放/拖动/实时流每帧在落点脑区扩散一圈（key=事件 id 重触发） */}
      {currentRegion && current && (
        <circle
          key={current.id}
          className="brain-ripple"
          cx={currentRegion.x}
          cy={currentRegion.y}
          r={16}
          fill="none"
          stroke={GROUP_COLORS[currentRegion.group]}
          strokeWidth={2}
        />
      )}
      {activities.map(({ region, count, magnitude, recent }) => {
        const color = GROUP_COLORS[region.group];
        const idx = REGION_DEFS.findIndex((x) => x.key === region.key);
        const r = radii.get(region.key) ?? 12;
        // 光晕与半径同量纲（对齐修复）：token 档下两者都看 burn——半径切了光晕不切
        // 会出现「大圆不发光/小圆发光」的口径打架
        const mag = metric === 'tokens' ? Math.sqrt((burn[idx] ?? 0) / maxBurn) : magnitude;
        const active = count > 0;
        const hover = recent.map(eventCardText).join('\n');
        const tip = metric === 'tokens' ? `token≈${formatTokens(burn[idx] ?? 0)}（环节触面事件数加权口径）\n${hover}` : hover;
        const isSelected = selected === region.key;
        const st = states[region.key];
        const delta = baselineOn ? baselineDelta(count, mappedTotal, baselineMean, idx) : null;
        const dimmed = chainActive && !!chain && !chain.regions.includes(region.key); // 非病灶区压暗
        return (
          <g
            key={region.key}
            data-region={region.key}
            onClick={() => onSelect(isSelected ? null : region.key)}
            style={{ cursor: 'pointer' }}
            opacity={dimmed ? 0.32 : 1}
          >
            {/* 光晕：活跃度量级的第二表达（半径同源同量纲），不承担状态语义 */}
            {mag > 0 && <circle cx={region.x} cy={region.y} r={r + 10 + 8 * mag} fill={color} opacity={0.1 + 0.16 * mag} />}
            {/* 状态外环：红=异常/琥珀=待决；窗尾仍在活动时呼吸 */}
            {st && st.status !== 'normal' && (
              <circle
                cx={region.x}
                cy={region.y}
                r={r + 5}
                fill="none"
                stroke={STATUS_COLORS[st.status]}
                strokeWidth={2.4}
                opacity={0.9}
                className={st.breathing ? 'brain-breath' : undefined}
              />
            )}
            <circle
              cx={region.x}
              cy={region.y}
              r={r}
              fill={active ? color : 'transparent'}
              stroke={active ? color : 'var(--border)'}
              strokeWidth={isSelected ? 3 : 1.6}
              opacity={active ? 0.88 : 0.9}
            />
            <title>{`${region.label} · ${count} 条${metric === 'tokens' ? ` · ${formatTokens(burn[idx] ?? 0)} tok` : ''}${tip ? '\n' + tip : ''}`}</title>
            <text x={region.x} y={region.y + r + 14} textAnchor="middle" fontSize={11} fill="var(--text-secondary)">
              {region.label}
              {count > 0 ? ` · ${count}` : ''}
            </text>
            {/* 基线偏差徽标：|Δ|≥20% 才打标（±20% 内属正常抖动） */}
            {delta !== null && Math.abs(delta) >= 20 && (
              <text x={region.x + r + 6} y={region.y - r + 6} fontSize={10} fontWeight={700} fill={delta > 0 ? STATUS_COLORS.error : 'var(--fn-color-success)'}>
                {delta > 0 ? '+' : ''}
                {delta}%
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}