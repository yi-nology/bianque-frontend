// 上下文窗口环形指示器（octop ContextWindowRing 形态）：输入条右端一枚 32px 环形
// 进度，中心写占用百分比；点击弹 280px 用量明细面板（与头部「上下文构成」条**同一份**
// 读数与同一块面板——ContextUsagePanel 复用）。
//
// 与头部堆叠条的关系：堆叠条答「上下文被什么吃了」（段位构成），环答「还剩多少」
// （窗口占比）⇒ 两个面各答一问，不互相替代。octop 把二者合成一处，扁鹊保留双面
// （运维台需要段位构成诊断），但**环的形态按 octop 逐项对齐**。
import { Popover } from 'antd';
import {
  useContextReading,
  ContextUsagePanel,
  pressureTone,
  CONTEXT_PRESSURE_HIGH,
  COMPACT_HINT,
  type PressureReading,
} from './contextComposition';

const R = 13; // 环半径（octop ContextWindowRing.tsx:313）
const C = 2 * Math.PI * R; // 周长
const SIZE = 32; // viewBox 边长

// 窗口占比三档色（批F3）：档位判据与 high/warn 色值**同源自** contextComposition 的
// pressureTone（阈值单处声明——不允许两处各判）；色值 token 化（G1 预演）。
// 仅 calm 档与面板不同（环用品牌色，面板用次级文本色）。
function ringTone(pct: number): string {
  return pressureTone(pct, 'var(--fn-color-brand)');
}

export function ContextWindowRing() {
  const reading = useContextReading();
  const pressure: PressureReading | null = reading?.pressure ?? null;
  // 无压力读数（没跑过环节 / 旧会话 / 压力面关闭）⇒ 不渲染环——空环是噪声。
  if (!reading || !pressure) return null;

  const pct = Math.max(0, Math.min(1, pressure.pct));
  const label = `${Math.round(pct * 100)}`;
  const dashOffset = C * (1 - pct);
  // ≥85%（阈值与面板同源单处声明）：title 主动提示 /compact——环是用户「下一步要发
  // 消息」的位置，提示放这里语境最对（面板里同句文案见 ContextUsagePanel）。
  const high = pct >= CONTEXT_PRESSURE_HIGH;
  const titleTail = high ? `${COMPACT_HINT}；点击看构成` : '点击看构成';

  return (
    <Popover
      content={<ContextUsagePanel segs={reading.segs} pressure={pressure} />}
      trigger="click"
      placement="topRight"
    >
      <button
        type="button"
        className="context-ring"
        role="progressbar"
        aria-valuenow={Number(label)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`上下文窗口占用 ${label}%`}
        title={`上下文窗口占用 ${label}%（${titleTail}）`}
      >
        <svg className="context-ring-svg" viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden>
          <circle className="context-ring-track" cx="16" cy="16" r={R} fill="none" strokeWidth="3" />
          <circle
            className="context-ring-progress"
            cx="16"
            cy="16"
            r={R}
            fill="none"
            strokeWidth="3"
            stroke={ringTone(pct)}
            strokeDasharray={C}
            strokeDashoffset={dashOffset}
            strokeLinecap="round"
            transform="rotate(-90 16 16)"
          />
        </svg>
        <span className="context-ring-label">{label}</span>
      </button>
    </Popover>
  );
}
