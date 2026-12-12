// 总览实时活动流卡（洞察面中卡）：SSE 连接状态点 + 事件行列表，行点击直达会话。
// 根元素用 .bq-insight-cell（flex 单元）而非 antd Col——洞察面改为 flex 自适应
// 栅格后，末行卡片靠 flex-grow 撑满（Col 固定跨度做不到，批次四百六十九）。
import { Card, Listy, Tooltip, Typography } from 'antd';
import { fmtRelative } from '../../utils/datetime';
import type { ActivityItemView } from '../../types/api/overview';
import { ACTIVITY_LABELS } from './overviewConstants';

// 活动流行：级别色点 + 类型标签 + 会话标题 + 相对时间，行点击直达会话。
// List→Listy（antd v6 List 弃用）：List.Item 的 padding 走 Listy 的 styles.item（原 inline
// 位置），cursor/onClick 下沉到 itemRender 内容层——Listy 的 item 壳不吃单行事件。
function ActivityRowView({ e, onOpen }: { e: ActivityItemView; onOpen: (id: string) => void }) {
  const levelColor = e.level === 'error' ? 'var(--fn-color-danger)' : e.level === 'warn' ? 'var(--fn-color-warning-text)' : 'var(--fn-color-success)';
  return (
    <div style={{ cursor: e.session_id ? 'pointer' : 'default' }} onClick={() => e.session_id && onOpen(e.session_id)}>
      <div style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <span style={{ width: 7, height: 7, borderRadius: '50%', background: levelColor, flexShrink: 0 }} />
        <span style={{ flexShrink: 0, fontSize: 12, color: 'var(--text-secondary)', minWidth: 64 }}>{ACTIVITY_LABELS[e.type] ?? e.type}</span>
        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13 }}>
          {e.title || e.session_id}
        </span>
        <span style={{ flexShrink: 0, fontSize: 11, color: 'var(--text-secondary)' }}>{fmtRelative(e.created_at, Date.now(), '')}</span>
      </div>
    </div>
  );
}

// 实时活动卡：connected 点亮 SSE 状态点；items=活动事件，onOpen=行点击跳会话时间线。
export function ActivityFeed(props: { items: ActivityItemView[]; connected: boolean; onOpen: (id: string) => void }) {
  const { items, connected, onOpen } = props;
  return (
    <div className="bq-insight-cell">
      <Card
        size="small"
        style={{ height: '100%' }}
        title={
          <span>
            实时活动
            <Tooltip title={connected ? 'SSE 已连接，事件实时推送' : '连接中/断线，自动重连'}>
              <span
                style={{
                  display: 'inline-block', width: 8, height: 8, borderRadius: '50%', marginLeft: 8,
                  background: connected ? 'var(--fn-color-success)' : 'var(--fn-text-quaternary)', verticalAlign: 'middle',
                }}
              />
            </Tooltip>
          </span>
        }
      >
        {items.length === 0 ? (
          // Listy 无 locale 空态（antd 迁移口径：空态外建）；文案沿用原 locale.emptyText，
          // 居中+次级色对齐原 .ant-list-empty-text 观感。
          <div style={{ padding: '12px 8px', textAlign: 'center' }}>
            <Typography.Text type="secondary" style={{ fontSize: 13 }}>
              暂无活动——发起对话后此处实时滚动生命周期/审批/告警/合议事件
            </Typography.Text>
          </div>
        ) : (
          <Listy
            items={items}
            // 稳定 key（M2d）：事件行以 SSE 事件 id 为身份（轮询/重放追加时行不重挂载）。
            rowKey="id"
            // 原 size=small + List.Item inline padding '4px 0' 的有效值（Listy 缺省 12px 16px 会撑开行高）。
            styles={{ item: { padding: '4px 0' } }}
            itemRender={(e) => <ActivityRowView e={e} onOpen={onOpen} />}
          />
        )}
      </Card>
    </div>
  );
}
