// useApprovalBadge -- 待审批徽标共享轮询（M2a 两级壳：IconRail 与 SideNav 同源，
// 防两处独立 10s 轮询双打接口）。与审批中心同源口径：listApprovals('pending',1,0).total。
// 页面隐藏时跳过（document.hidden，SideNav 原语义）；卸载防 setState。
import { useEffect, useState } from 'react';
import { listApprovals } from '../api/approvals';
import { useAuthStore } from '../store/authStore';

const BADGE_POLL_MS = 10_000;

export function useApprovalBadge(): number {
  const [count, setCount] = useState(0);
  // 匿名态不轮询（M2c 走查：匿名必 401 的 approvals 轮询每 10s 刷 console error 且零信息）
  // ——登录态切换回来时 effect 依赖变化自动重启轮询。
  const anonymous = useAuthStore((s) => s.role === 'anonymous');
  useEffect(() => {
    if (anonymous) {
      setCount(0);
      return;
    }
    let alive = true;
    const poll = () => {
      if (document.hidden) return;
      void listApprovals('pending', 1, 0)
        .then((r) => alive && setCount(r.total ?? 0))
        .catch(() => {});
    };
    poll();
    const timer = setInterval(poll, BADGE_POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [anonymous]);
  return count;
}
