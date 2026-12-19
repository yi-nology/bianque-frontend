// 会话参与者（LoopForge §会话「参与者按实际发过消息的用户统计」对齐）：
// 头部紧凑堆叠头像，点击浮层列出全部发言人（antd Popover 外部点击/Esc 自动关闭）；
// 数据源=事件流 user_input.payload.author（人类登录身份，后端 PublishUserInput 落）。
// 旧事件无 author / 机器 / 匿名不产生参与者 → 不渲染（零噪音）。
import { Popover, Tooltip, Typography } from 'antd';
import { useMemo } from 'react';
import { useSessionStore } from '../../store/sessionStore';

const MAX_FACES = 3;

// participantsOf 从事件流感言人（保序去重；仅 user_input 且 author 非空）。
export function participantsOf(events: { type: string; payload?: Record<string, unknown> }[]): string[] {
  const out: string[] = [];
  for (const ev of events) {
    if (ev.type !== 'user_input') continue;
    const raw = ev.payload?.author;
    const author = typeof raw === 'string' ? raw.trim() : '';
    if (author && !out.includes(author)) out.push(author);
  }
  return out;
}

function Face({ name }: { name: string }) {
  return (
    <span className="session-person-face" aria-hidden>
      {(name || '?').slice(0, 1).toUpperCase()}
    </span>
  );
}

export function Participants() {
  const events = useSessionStore((s) => s.events);
  const people = useMemo(() => participantsOf(events), [events]);
  if (people.length === 0) return null;
  const shown = people.slice(0, MAX_FACES);
  const hidden = people.length - shown.length;
  const label = `${people.length} 人发过言：${people.join('、')}`;
  const faces = (
    <span className="session-people" role="button" tabIndex={0} aria-label={label} title={label}>
      {shown.map((p, i) => (
        <span key={p} className={i > 0 ? 'is-stacked' : undefined}>
          <Face name={p} />
        </span>
      ))}
      {hidden > 0 && <span className="session-person-count">+{hidden}</span>}
    </span>
  );
  if (people.length === 1) {
    return <Tooltip title={label}>{faces}</Tooltip>;
  }
  return (
    <Popover
      trigger="click"
      placement="bottomLeft"
      content={
        <div style={{ minWidth: 160 }}>
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>
            {people.length} 人发过言
          </Typography.Text>
          <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {people.map((p) => (
              <div key={p} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                <Face name={p} />
                <span>{p}</span>
              </div>
            ))}
          </div>
        </div>
      }
    >
      {faces}
    </Popover>
  );
}
