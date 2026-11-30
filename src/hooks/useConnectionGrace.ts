import { useEffect, useRef, useState } from 'react';
import { useSessionStore } from '../store/sessionStore';

const GRACE_MS = 5000; // 实测标定（批728）：43 上 bootstrap（快照+补页+订阅）≈3-5s，2.5s 仍会在慢衔接闪现

// 断连胶囊宽限期（批728）：切会话/新建时 selectSession 有意把 connected 踩 false、
// 新流的 bootstrap（快照+补页+订阅）要数秒——这段衔接窗口里胶囊闪现是「正常衔接
// 噪音」不是故障（批727 控制台走查实弹：每次建会话必现「连接断开·立即重连」横幅）。
// 口径：connected=false 持续超 GRACE_MS 才亮胶囊；reconnectCount>0（真实退避重试
// 已发生）不豁免——真实故障立刻可见。宽限期内连上（connected 回 true）即静默。
export function useConnectionGrace(): boolean {
  const connected = useSessionStore((s) => s.connected);
  const reconnectCount = useSessionStore((s) => s.reconnectCount);
  const [visible, setVisible] = useState(connected || reconnectCount > 0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (connected || reconnectCount > 0) {
      setVisible(connected || reconnectCount > 0);
      return;
    }
    setVisible(false);
    timer.current = setTimeout(() => setVisible(true), GRACE_MS);
  }, [connected, reconnectCount]);

  return visible;
}
