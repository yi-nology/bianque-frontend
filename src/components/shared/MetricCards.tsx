// 页头指标卡（LoopForge design.md 知识中心/RSI 面板语言）：标签 12px、数值 26px/600
// 等宽数字、脚注 12px 弱化色。四列栅格，窄屏两列；纯展示组件，数据由页面组装。
import type { ReactNode } from 'react';

export interface MetricItem {
  key: string;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'neutral' | 'ok' | 'warn' | 'bad';
}

export function MetricCards({ items }: { items: MetricItem[] }) {
  return (
    <div className="bq-metrics">
      {items.map((m) => (
        <div key={m.key} className={`bq-metric bq-metric--${m.tone ?? 'neutral'}`}>
          <div className="bq-metric-label">{m.label}</div>
          <div className="bq-metric-value">{m.value}</div>
          {m.hint ? <div className="bq-metric-hint">{m.hint}</div> : null}
        </div>
      ))}
    </div>
  );
}