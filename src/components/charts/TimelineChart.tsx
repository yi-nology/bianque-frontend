// 时间线（故障演进/执行时序）：纵向事件列——左列时间字面（mono）、中轴状态圆点+
// 连接线、右侧标签+描述。文本为主，用 HTML+CSS 变量而非 SVG 坐标范式（无需缩放，
// 主题自动跟随）；状态色与拓扑图同单源（chartShared）。事件已在 utils/charts.ts
// 归一期保证非空，超高（事件多）内滚不撑破图表网格行。
import type { ChartSpecVM } from '../../types/domain';
import { STATUS_COLOR, STATUS_TEXT, statusColor } from './chartShared';

type TimelineSpec = Extract<ChartSpecVM, { kind: 'timeline' }>;

const MAX_H = 264; // 图表网格单元内的最大高度，超出内滚

export function TimelineChart({ spec }: { spec: TimelineSpec }) {
  const events = spec.events;
  return (
    <div style={{ maxHeight: MAX_H, overflowY: 'auto', padding: '2px 0' }}>
      {events.map((ev, i) => {
        const last = i === events.length - 1;
        return (
          <div key={i} style={{ display: 'flex', alignItems: 'stretch', gap: 8 }}>
            {/* 时间列（缺省留空占位，轴对齐不晃） */}
            <div
              className="mono"
              style={{ width: 56, flexShrink: 0, textAlign: 'right', fontSize: 10, color: 'var(--text-secondary)', paddingTop: 3 }}
            >
              {ev.time ?? ''}
            </div>
            {/* 状态点 + 连接线 */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: 10, flexShrink: 0 }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  marginTop: 4,
                  flexShrink: 0,
                  background: statusColor(ev.status),
                  // 批G1：STATUS_COLOR 已 token 化（var 引用），hex alpha 后缀拼法失效——
                  // 改 color-mix（≈原 #RRGGBB30 的 19% 透明晕圈，octop-tokens 已有 color-mix 先例）。
                  boxShadow:
                    ev.status && ev.status !== 'ok'
                      ? `0 0 0 2px color-mix(in srgb, ${STATUS_COLOR[ev.status]} 19%, transparent)`
                      : undefined,
                }}
              />
              {!last && <span style={{ flex: 1, width: 1, minHeight: 8, background: 'var(--border)', marginTop: 2 }} />}
            </div>
            {/* 标签 + 描述 */}
            <div style={{ minWidth: 0, paddingBottom: last ? 2 : 10 }}>
              <div style={{ fontSize: 12, lineHeight: '16px', color: 'var(--text-strong)', overflowWrap: 'anywhere' }}>
                {ev.label}
                {ev.status && (
                  <span style={{ marginLeft: 6, fontSize: 10, color: STATUS_COLOR[ev.status] }}>{STATUS_TEXT[ev.status]}</span>
                )}
              </div>
              {ev.desc && (
                <div style={{ fontSize: 11, lineHeight: '15px', color: 'var(--text-secondary)', overflowWrap: 'anywhere' }}>{ev.desc}</div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
