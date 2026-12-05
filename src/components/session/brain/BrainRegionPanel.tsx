// 脑区详情卡（自 BrainView.tsx 拆出，行为逐字）：选中脑区全量事件 / 未分区盲区
// 事件。头部=类型分布指标条 + 慢工具 top / 审批等待量化；控件=文本过滤 + 只看异常；
// 条目异常红字、可展开 payload 全文、可跳回时间线。分组展开态由主组件持有（跨帧
// 不丢），本组件只渲染与回传动作。
import type { Dispatch, SetStateAction } from 'react';
import { Empty, Input, Tooltip } from 'antd';
import { ExportOutlined } from '@ant-design/icons';
import {
  eventCardText,
  eventIsAnomaly,
  expandableText,
  STATUS_COLORS,
  TYPE_NOUN,
  type ApprovalWaitSummary,
  type RegionActivity,
  type RegionStats,
  type ToolLatency,
} from '../../../runtime/projections/brain';
import { fmtDur } from '../../../runtime/projections/waterfall';
import type { WireEvent } from '../../../types/domain';
import { GROUP_PAGE } from './anatomy';
import { StatsLine } from './StatsLine';

export interface BrainRegionPanelProps {
  showUnmapped: boolean;
  selected: string | null;
  selectedAct: RegionActivity | null;
  filtering: boolean;
  panelStats: RegionStats;
  panelList: WireEvent[];
  latTop: ToolLatency[];
  waits: ApprovalWaitSummary;
  filterQ: string;
  onFilterQ: (v: string) => void;
  anomalyOnly: boolean;
  onToggleAnomaly: () => void;
  panelGroups: { type: string; items: WireEvent[] }[];
  groupOpen: Record<string, boolean>;
  setGroupOpen: Dispatch<SetStateAction<Record<string, boolean>>>;
  groupFull: Record<string, boolean>;
  setGroupFull: Dispatch<SetStateAction<Record<string, boolean>>>;
  expandedRows: Record<number, boolean>;
  setExpandedRows: Dispatch<SetStateAction<Record<number, boolean>>>;
  onJump?: (ev: WireEvent) => void;
}

export function BrainRegionPanel(props: BrainRegionPanelProps) {
  const {
    showUnmapped, selected, selectedAct, filtering, panelStats, panelList, latTop, waits,
    filterQ, onFilterQ, anomalyOnly, onToggleAnomaly, panelGroups,
    groupOpen, setGroupOpen, groupFull, setGroupFull, expandedRows, setExpandedRows, onJump,
  } = props;

  return (
    <div style={{ width: 320, flex: 'none', overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8, padding: '10px 12px', background: 'var(--chart-bg)' }}>
      <div style={{ fontWeight: 600, marginBottom: 6 }}>
        {showUnmapped ? '未分区事件' : selectedAct?.region.label}
        <span style={{ color: 'var(--text-secondary)', fontWeight: 400 }}>
          {filtering ? ` · 过滤 ${panelStats.count} / 窗内 ${panelList.length} 条` : ` · 窗内 ${panelStats.count} 条`}
        </span>
        {panelStats.errors > 0 && <span style={{ color: STATUS_COLORS.error, fontWeight: 400 }}> · 错误 {panelStats.errors}</span>}
      </div>
      <StatsLine stats={panelStats} />
      {selected === 'cerebellum' && latTop.length > 0 && (
        <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 6, lineHeight: 1.7 }}>
          <div style={{ fontWeight: 600 }}>慢工具 top{latTop.length}（条长=合计占比）</div>
          {latTop.map((t) => {
            const share = t.totalMs / Math.max(1, latTop[0].totalMs);
            return (
              <div key={t.tool} className="mono" title={`${t.tool} · 合计 ${t.totalMs}ms / ${t.count} 次 · max ${t.maxMs}ms`}>
                <div style={{ display: 'flex', gap: 6, alignItems: 'baseline' }}>
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.tool}</span>
                  <span style={{ flexShrink: 0 }}>
                    {t.totalMs >= 1000 ? `${(t.totalMs / 1000).toFixed(1)}s` : `${t.totalMs}ms`} / {t.count} 次 · max {t.maxMs}ms
                  </span>
                </div>
                <div style={{ height: 3, background: 'var(--border)', borderRadius: 2, overflow: 'hidden' }}>
                  <div style={{ width: `${Math.round(share * 100)}%`, height: '100%', background: 'var(--fn-color-warning)' }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
      {selected === 'basal' && waits.waits.length > 0 && (
        <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 6, lineHeight: 1.7 }}>
          <div style={{ fontWeight: 600 }}>审批等待（approval_id 窗内配对）</div>
          {waits.waits.slice(0, 5).map((w, i) => (
            <div key={`${w.requestedAt}:${i}`} className="mono">
              {w.requestedAt.slice(11, 19)} {w.pending ? '未决' : '已裁'} · 等 {fmtDur(w.waitMs)}
              {w.riskLevel ? ` · ${w.riskLevel}` : ''}
            </div>
          ))}
          {waits.waits.length > 5 && <div>…共 {waits.waits.length} 单</div>}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
        <Input
          size="small"
          allowClear
          placeholder="过滤：类型 / 摘要"
          value={filterQ}
          onChange={(e) => onFilterQ(e.target.value)}
        />
        <Tooltip title="只看异常：error 级事件与失败环节收口（step_finished failed）">
          <span
            onClick={onToggleAnomaly}
            style={{
              fontSize: 11,
              flexShrink: 0,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              userSelect: 'none',
              color: anomalyOnly ? STATUS_COLORS.error : 'var(--text-secondary)',
              fontWeight: anomalyOnly ? 600 : 400,
            }}
          >
            {anomalyOnly ? '只看异常：开' : '只看异常'}
          </span>
        </Tooltip>
      </div>
      {panelGroups.length === 0 ? (
        <Empty
          description={filtering ? '无匹配条目——放宽过滤或关闭只看异常' : showUnmapped ? '截断点前无未分区事件' : '截断点前该脑区无事件'}
          image={Empty.PRESENTED_IMAGE_SIMPLE}
        />
      ) : (
        panelGroups.map(({ type, items }, gi) => {
          const openKey = `${showUnmapped ? '__unmapped__' : selectedAct?.region.key}:${type}`;
          const open = groupOpen[openKey] ?? gi === 0; // 缺省展开最忙的一组
          const full = groupFull[openKey] ?? false;
          const shown = full ? items : items.slice(0, GROUP_PAGE);
          return (
            <div key={type} style={{ marginBottom: 6 }}>
              <div
                onClick={() => setGroupOpen((m) => ({ ...m, [openKey]: !open }))}
                style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', cursor: 'pointer', padding: '3px 0', userSelect: 'none' }}
              >
                {open ? '▾' : '▸'} {TYPE_NOUN[type] ? `${TYPE_NOUN[type]} · ` : ''}
                {type} × {items.length}
              </div>
              {open &&
                shown.map((ev) => {
                  const full = expandableText(ev);
                  const isOpen = !!expandedRows[ev.id];
                  return (
                    <div key={ev.id}>
                      <Tooltip title={onJump ? '点击跳回时间线对应位置' : eventCardText(ev)}>
                        <div
                          className="brain-item"
                          onClick={onJump ? () => onJump(ev) : undefined}
                          style={{
                            fontSize: 12,
                            padding: '4px 2px',
                            borderBottom: '1px solid var(--border)',
                            wordBreak: 'break-all',
                            color: eventIsAnomaly(ev) ? STATUS_COLORS.error : 'var(--text-secondary)',
                            display: 'flex',
                            gap: 4,
                            alignItems: 'baseline',
                          }}
                        >
                          {full && (
                            <span
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedRows((m) => ({ ...m, [ev.id]: !m[ev.id] }));
                              }}
                              title={isOpen ? '收起' : '展开全文'}
                              style={{ cursor: 'pointer', flexShrink: 0, fontSize: 10, opacity: 0.75, userSelect: 'none' }}
                            >
                              {isOpen ? '▾' : '▸'}
                            </span>
                          )}
                          <span style={{ flex: 1 }}>{eventCardText(ev)}</span>
                          {onJump && <ExportOutlined style={{ fontSize: 10, opacity: 0.6, flexShrink: 0 }} />}
                        </div>
                      </Tooltip>
                      {full && isOpen && (
                        <div
                          className="mono"
                          style={{
                            fontSize: 11,
                            padding: '6px 8px',
                            borderBottom: '1px solid var(--border)',
                            background: 'var(--chart-bg)',
                            color: 'var(--text-secondary)',
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                            lineHeight: 1.7,
                            maxHeight: 240,
                            overflowY: 'auto',
                          }}
                        >
                          {full}
                        </div>
                      )}
                    </div>
                  );
                })}
              {open && !full && items.length > shown.length && (
                <div
                  onClick={() => setGroupFull((m) => ({ ...m, [openKey]: true }))}
                  className="brain-item"
                  style={{ fontSize: 11, color: 'var(--fn-color-brand)', padding: '3px 0' }}
                >
                  展开余 {items.length - shown.length} 条…
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
