// 列表页三态（空 / 错 / 加载）单出口（批 G2，octop「失败面独立成框」同款纪律）：
// 此前各 View 失败面散落——纯吞（渲染成空态）、toast+空态（不可分辨）、甚至无
// .catch（loading 永挂）⇒「服务挂了」和「真的没数据」在界面上长一个样。三组件
// 把三种状态收敛成语义可分辨的单源：
//   EmptyState  —— 真空列表：BianqueEmpty compact 插画 + 引导文案（bq-table-empty
//                  系视觉，与表格内空态同一形态出处）；
//   ErrorState  —— 失败：ErrorPanel 系视觉（独立成框 + role=alert）+ 重试钮，
//                  错误正文给 errMsg 可读信息（不吞不猜）；
//   LoadingState —— 装载中：骨架占位 + 文案（ExtApiView「探测中」占位收敛于此）。
// 消费口径：各 View 增 loadError 状态位，catch 分支改写 loadError（不再 set([]) /
// 不再纯吞），重试回调指向原装载函数。
import { Skeleton, Typography } from 'antd';
import type { ReactNode } from 'react';
import { BianqueEmpty } from './BianqueEmpty';
import { ErrorPanel, ErrorPanelActions } from './ErrorPanel';

/** 空态：真空列表（服务成功返回但确实没数据）。compact 插画 + 引导文案。 */
export function EmptyState(props: { title: string; hint?: string; size?: 'default' | 'compact'; children?: ReactNode }) {
  const { title, hint, size = 'compact', children } = props;
  return (
    <div className="bq-table-empty">
      <BianqueEmpty size={size} />
      <Typography.Text strong>{title}</Typography.Text>
      {hint && (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {hint}
        </Typography.Text>
      )}
      {children}
    </div>
  );
}

/** 错误态：装载失败。ErrorPanel 系视觉（独立成框 / role=alert）+ 重试钮。 */
export function ErrorState(props: { title?: string; error: unknown; onRetry?: () => void; retryLabel?: string }) {
  const { title = '加载失败', error, onRetry, retryLabel = '重试' } = props;
  // 错误正文取可读信息：Error.message 优先（errMsg 同口径），字符串透传，其余 String 化。
  const detail =
    error instanceof Error ? error.message : typeof error === 'string' ? error : String(error);
  return (
    <ErrorPanel
      title={title}
      detail={detail || undefined}
      actions={onRetry ? <ErrorPanelActions onRetry={onRetry} retryLabel={retryLabel} /> : undefined}
    />
  );
}

/** 装载态：骨架占位 + 文案。 */
export function LoadingState(props: { rows?: number; label?: string }) {
  const { rows = 3, label = '加载中…' } = props;
  return (
    <div className="bq-loading-state" role="status" aria-label={label}>
      <Skeleton active title={false} paragraph={{ rows }} />
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {label}
      </Typography.Text>
    </div>
  );
}
