// 聚合指标条（自 BrainView.tsx 拆出，行为逐字）：类型分布 top + 时间跨度 + 工具时延。
import type { RegionStats } from '../../../runtime/projections/brain';

export function StatsLine({ stats }: { stats: RegionStats }) {
  const span =
    stats.firstAt && stats.lastAt
      ? `${stats.firstAt.slice(11, 19)} → ${stats.lastAt.slice(11, 19)}`
      : null;
  const latency =
    stats.latencySum !== undefined && stats.latencyCount
      ? stats.latencySum >= 1000
        ? `${(stats.latencySum / 1000).toFixed(1)}s / ${stats.latencyCount} 次`
        : `${stats.latencySum}ms / ${stats.latencyCount} 次`
      : null;
  return (
    <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 8, lineHeight: 1.7 }}>
      {stats.byType.length > 0 && (
        <div>
          {stats.byType.slice(0, 4).map((t) => `${t.type}×${t.count}`).join(' · ')}
          {stats.byType.length > 4 ? ' …' : ''}
        </div>
      )}
      {span && <div>跨度 {span}</div>}
      {latency && <div>工具时延 {latency}</div>}
    </div>
  );
}