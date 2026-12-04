import { useEffect, useRef, useState } from 'react';
import { useSessionStore } from '../store/sessionStore';

const GRACE_MS = 5000; // 实测标定（批728）：43 上 bootstrap（快照+补页+订阅）≈3-5s，2.5s 仍会在慢衔接闪现

// 断连胶囊宽限期（批728；2026-12-04 修正语义）：切会话/新建时 selectSession 有意把
// connected 踩 false、新流的 bootstrap（快照+补页+订阅）要数秒——这段衔接窗口里胶囊
// 闪现是「正常衔接噪音」不是故障（批727 控制台走查实弹：每次建会话必现「连接断开·
// 立即重连」横幅）。
//
// 返回**胶囊是否应显示**（此前返回值语义在 TopBar/SessionHeader 两处一正一反，
// SessionHeader 侧方向是反的——连接正常时反而会渲染胶囊）：
//   - connected=true            → 不显示
//   - 断开 <GRACE_MS             → 不显示（衔接宽限）
//   - 断开 ≥GRACE_MS             → 显示
//   - reconnectCount>0（已真实退避重试）→ 立即显示，不豁免
// 注意：终态会话（succeeded/failed/cancelled）由消费面另行抑制——SSE 在回合结束后
// 主动关闭是预期行为，不是断连（后端重发版后完成态会话亮横幅的实弹根因）。
export function useConnectionGrace(): boolean {
  const connected = useSessionStore((s) => s.connected);
  const reconnectCount = useSessionStore((s) => s.reconnectCount);
  const [graceElapsed, setGraceElapsed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (connected || reconnectCount > 0) {
      setGraceElapsed(false); // 已连上 / 已有真实重试：宽限计时归零
      return;
    }
    setGraceElapsed(false);
    timer.current = setTimeout(() => setGraceElapsed(true), GRACE_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [connected, reconnectCount]);

  if (connected) return false;
  if (reconnectCount > 0) return true;
  return graceElapsed;
}