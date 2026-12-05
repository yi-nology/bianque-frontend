// 统一状态徽标（对标 LoopForge .hui-badge）：一处词表 + 一处色调 + 呼吸灯。
// 为什么不用 antd Tag：Tag 是矩形色块，运行态无法表达「正在动」；LoopForge 的
// 运行/待确认状态统一用「胶囊 + 圆点/图标 + 呼吸灯」，跨页面（运行列表/详情/
// 审批/会话头）视觉一致。呼吸灯只在 running，且 prefers-reduced-motion 下关闭。
import type { JSX } from 'react'; // React 19：JSX namespace 移出全局
import { SESSION_LABELS } from './StatusTag';

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent';

const TONE: Record<string, Tone> = {
  created: 'neutral',
  running: 'info',
  waiting_approval: 'warning',
  paused: 'warning',
  succeeded: 'success',
  failed: 'danger',
  timed_out: 'danger',
  cancelled: 'neutral',
};

// 节点状态（chain_node payload.status）与审批状态共用同一徽标。
const NODE_TONE: Record<string, Tone> = {
  running: 'info',
  waiting: 'warning',
  waiting_approval: 'warning',
  approved: 'success',
  succeeded: 'success',
  failed: 'danger',
  rejected: 'danger',
  expired: 'warning',
  interrupted: 'warning',
  skipped: 'neutral',
  created: 'neutral',
  blocked: 'danger',
  degraded: 'warning',
};

const NODE_LABELS: Record<string, string> = {
  running: '执行中',
  waiting: '待决策',
  waiting_approval: '待审批',
  approved: '已批准',
  succeeded: '已完成',
  failed: '失败',
  rejected: '已驳回',
  expired: '已超时',
  interrupted: '已中断',
  skipped: '跳过',
  created: '已创建',
  blocked: '阻塞',
  degraded: '降级',
};

export function StatusBadge({
  status,
  kind = 'session',
}: {
  status?: string | null;
  kind?: 'session' | 'node';
}): JSX.Element {
  const s = status ?? '';
  const label = kind === 'session' ? SESSION_LABELS[s] ?? s : NODE_LABELS[s] ?? s;
  const tone = (kind === 'session' ? TONE[s] : NODE_TONE[s]) ?? 'neutral';
  const live = s === 'running';
  return (
    <span className={`bq-state bq-state--${tone}`} data-status={s}>
      {live ? <span className="bq-lamp" aria-hidden /> : <span className="bq-state-dot" aria-hidden />}
      <span>{label || '未知'}</span>
    </span>
  );
}
