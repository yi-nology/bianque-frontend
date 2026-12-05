// 脑图连线层（自 BrainView.tsx 拆出，行为逐字）：调度通路族谱曲线 + 病灶链逐跳
// 有向曲线段。纯展示，数据与判据全在上游投影层。
import {
  GROUP_COLORS,
  STATUS_COLORS,
  type FailureChain,
  type PathwayState,
  type RegionActivity,
} from '../../../runtime/projections/brain';

// 弓向按通路 key 定死（from/to 互换同一条弧），宽度/透明度仍随流量。
function bowSign(key: string): number {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) | 0;
  return (h & 1) === 0 ? 1 : -1;
}

// PathwayLine 通路连线（二百三十一连线治理）：直线→贝塞尔，端点从圆心缩到**圆缘**
//（不再穿圆糊标签）；未点亮=窗内零流量→不画（亮线才有语义）。
export function PathwayLine({ pw, activities, radii }: { pw: PathwayState; activities: RegionActivity[]; radii: Map<string, number> }) {
  if (pw.count === 0) return null;
  const from = activities.find((a) => a.region.key === pw.pathway.from)?.region;
  const to = activities.find((a) => a.region.key === pw.pathway.to)?.region;
  if (!from || !to) return null;
  const rFrom = radii.get(from.key) ?? 12;
  const rTo = radii.get(to.key) ?? 12;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const x1 = from.x + ux * (rFrom + 3);
  const y1 = from.y + uy * (rFrom + 3);
  const x2 = to.x - ux * (rTo + 6);
  const y2 = to.y - uy * (rTo + 6);
  const bow = Math.min(64, Math.max(14, len * 0.16)) * bowSign(pw.pathway.key);
  const cx = (x1 + x2) / 2 - uy * bow;
  const cy = (y1 + y2) / 2 + ux * bow;
  return (
    <path
      d={`M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`}
      fill="none"
      stroke={GROUP_COLORS[to.group]}
      strokeWidth={1.4 + 2.6 * pw.intensity}
      strokeDasharray="6 4"
      opacity={0.28 + 0.42 * pw.intensity}
      className="brain-flow"
    >
      <title>{`${pw.pathway.label} · ${pw.count} 条`}</title>
    </path>
  );
}

// ChainLine 病灶链（二百三十一连线治理）：单条 polyline→逐 hop 曲线段——每段自带
// 方向箭头（时序因果「怎么传到死的」有向可读），弓向按段奇偶交替成 S 形（相邻段
// 不再叠直线）；端点贴圆缘+箭头顶缘不穿圆；hop 序号徽标钉在段起点圆缘上（数到几
// 就是第几跳）。压暗非链区/红线仍走病灶链原语义不变。
export function ChainLine({ chain, activities, radii }: { chain: FailureChain; activities: RegionActivity[]; radii: Map<string, number> }) {
  const pts = chain.regions
    .map((k) => activities.find((a) => a.region.key === k)?.region)
    .filter((r): r is NonNullable<typeof r> => !!r);
  const segs: { d: string; x: number; y: number; idx: number }[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const from = pts[i];
    const to = pts[i + 1];
    const rFrom = radii.get(from.key) ?? 12;
    const rTo = radii.get(to.key) ?? 12;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const x1 = from.x + ux * (rFrom + 4);
    const y1 = from.y + uy * (rFrom + 4);
    const x2 = to.x - ux * (rTo + 9); // 箭头顶到圆缘，线尾再让一档
    const y2 = to.y - uy * (rTo + 9);
    const bow = Math.min(34, len * 0.14) * (i % 2 === 0 ? 1 : -1);
    segs.push({ d: `M ${x1} ${y1} Q ${(x1 + x2) / 2 - uy * bow} ${(y1 + y2) / 2 + ux * bow} ${x2} ${y2}`, x: x1, y: y1, idx: i });
  }
  return (
    <g>
      {segs.map((s) => (
        <path
          key={s.idx}
          d={s.d}
          fill="none"
          stroke={STATUS_COLORS.error}
          strokeWidth={2.2}
          strokeDasharray="7 5"
          opacity={0.85}
          className="brain-flow"
          markerEnd="url(#bq-chain-arrow)"
        >
          <title>{`病灶链第 ${s.idx + 1} 跳 → ${s.idx + 2} 跳`}</title>
        </path>
      ))}
      {segs.map((s) => (
        <g key={`b${s.idx}`} pointerEvents="none">
          <circle cx={s.x} cy={s.y} r={7} fill={STATUS_COLORS.error} opacity={0.92} />
          <text x={s.x} y={s.y + 3.5} textAnchor="middle" fontSize={9} fontWeight={700} fill="var(--fn-color-on-brand)">
            {s.idx + 1}
          </text>
        </g>
      ))}
    </g>
  );
}