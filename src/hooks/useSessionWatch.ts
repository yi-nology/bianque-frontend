// useSessionWatch：多会话只读投影的取数侧（纯投影见 runtime/projections/sessionWatch）。
// 两路上游：全局会话列表（store 已轮询，命中即用）+ 列表窗外的按 ID 详情补拉
// （getSession，首次立即取、此后 pollMs 轮询——关联会话可能早已翻出列表窗）。
// 纪律：列表在就不打详情（防双源打架与 N 发轮询放大）；同 ID 并发短路；卸载后
// 迟到回包不落 state。观看集合封闭（去重保序、上限 WATCH_MAX），其余状态零写面。
import { useEffect, useMemo, useRef, useState } from 'react';
import { getSession } from '../api/sessions';
import { useSessionStore } from '../store/sessionStore';
import {
  buildSessionWatch,
  WATCH_MAX,
  type SessionWatchDetail,
  type SessionWatchFlags,
  type SessionWatchView,
} from '../runtime/projections/sessionWatch';

const DEFAULT_POLL_MS = 15_000;

export interface UseSessionWatchOpts {
  pollMs?: number;
}

export function useSessionWatch(ids: readonly string[], opts: UseSessionWatchOpts = {}): Record<string, SessionWatchView> {
  const list = useSessionStore((s) => s.sessions);
  const pollMs = opts.pollMs ?? DEFAULT_POLL_MS;
  // 依赖键：调用侧常传新建数组（detail.session_ids），按内容收敛防效应抖动。
  const key = useMemo(() => [...new Set(ids.filter(Boolean))].slice(0, WATCH_MAX).join('\u0000'), [ids]);
  const watched = useMemo(() => (key ? key.split('\u0000') : []), [key]);
  const [details, setDetails] = useState<Record<string, SessionWatchDetail>>({});
  const [flags, setFlags] = useState<SessionWatchFlags>({ loading: {}, errors: {} });
  const inflight = useRef(new Set<string>());

  useEffect(() => {
    if (!watched.length) {
      // 抽屉关闭/关联清空：清掉本轮补拉缓存，重开重新取（列表命中的部分本来就免取）。
      setDetails({});
      setFlags({ loading: {}, errors: {} });
      return;
    }
    let alive = true;
    const load = () => {
      const current = useSessionStore.getState().sessions;
      const listed = new Set(current.map((s) => s.session_id));
      for (const id of watched) {
        if (listed.has(id) || inflight.current.has(id)) continue;
        inflight.current.add(id);
        setFlags((f) => ({ ...f, loading: { ...f.loading, [id]: true }, errors: { ...f.errors, [id]: false } }));
        getSession(id)
          .then((r) => {
            if (!alive) return;
            setDetails((d) => ({ ...d, [id]: r.session }));
          })
          .catch(() => {
            if (!alive) return;
            setFlags((f) => ({ ...f, errors: { ...f.errors, [id]: true } }));
          })
          .finally(() => {
            inflight.current.delete(id);
            if (!alive) return;
            setFlags((f) => ({ ...f, loading: { ...f.loading, [id]: false } }));
          });
      }
    };
    load();
    const t = setInterval(load, pollMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [watched, pollMs]);

  return useMemo(() => buildSessionWatch(watched, list, details, flags), [watched, list, details, flags]);
}

// 类型再导出（消费侧按需取用，导入面单一）。
export type { SessionWatchView };