// 会话产物数据面（LoopForge 对齐：会话头产物入口 / 未读计数 / 新产物自动展开）。
//
// 数据源只有既有端点 listSessionArtifacts（零新增 API）：
// - 拉取时机：会话切换 + artifact_registered 事件（只扫最近 30 条事件，避免逐事件全量扫描）；
// - 未读口径：产物**最新版本**创建时间 > 本会话已读时刻（localStorage 按会话记，
//   跨刷新保留）。首次打开某会话时以「此刻」播种已读基线——历史产物不算未读，
//   与 LoopForge「离开期间完成才算未读」同语义；
// - markSeen：把已读时刻推进到「当前时间」（版本时间来自服务端，客户端钟偏差
//   不应造成永远差一条）。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listSessionArtifacts } from '../api/artifacts';
import type { ArtifactItemView } from '../api/artifacts';
import { useSessionStore } from '../store/sessionStore';
import { lsGetString, lsSetString } from '../utils/localStorage';

const seenKey = (sid: string): string => `bianque:session:artifacts-seen:${sid}`;

/** 产物最新版本时间（无版本行时回落产物创建时间）。 */
export function latestArtifactAt(a: ArtifactItemView): string {
  return a.versions.reduce((max, v) => (v.created_at > max ? v.created_at : max), a.created_at);
}

/**
 * ISO 时间的毫秒值（**必须数值比较**：服务端时间带 +08:00，客户端基准是 Z 串，
 * 直接字典序比较会把 11:41+08:00 误判成晚于 04:33Z——实弹「未读徽标恒 1」即此因）。
 */
export function tsOf(s: string): number {
  const n = Date.parse(s);
  return Number.isFinite(n) ? n : 0;
}

/** 产物最新版本的毫秒时间。 */
export function latestArtifactTs(a: ArtifactItemView): number {
  return a.versions.reduce((max, v) => Math.max(max, tsOf(v.created_at)), tsOf(a.created_at));
}

export interface SessionArtifactsState {
  items: ArtifactItemView[];
  /** 未读产物数（最新版本时间晚于已读基线）。 */
  unread: number;
  loading: boolean;
  /** 新产物事件到达计数（仅用于自动展开；历史回放不计数）。 */
  arrival: number;
  markSeen: () => void;
  reload: () => void;
}

export function useSessionArtifacts(sessionID: string | null | undefined): SessionArtifactsState {
  const [items, setItems] = useState<ArtifactItemView[]>([]);
  const [loading, setLoading] = useState(false);
  const [seenAt, setSeenAt] = useState('');
  const [arrival, setArrival] = useState(0);

  const load = useCallback(
    (sid: string, silent = false): void => {
      if (!silent) setLoading(true);
      listSessionArtifacts(sid)
        .then((r) => setItems(r.items ?? []))
        .catch(() => {
          // 产物面是增强面：失败保持旧列表（入口不因一次抖动消失），不弹错打断会话。
        })
        .finally(() => {
          if (!silent) setLoading(false);
        });
    },
    [],
  );

  // 会话切换：清列表、播种已读基线、首拉。
  useEffect(() => {
    if (!sessionID) {
      setItems([]);
      setSeenAt('');
      setArrival(0);
      return;
    }
    const stored = lsGetString(seenKey(sessionID));
    const base = stored ?? new Date().toISOString();
    if (!stored) lsSetString(seenKey(sessionID), base);
    setSeenAt(base);
    setItems([]);
    setArrival(0);
    load(sessionID);
  }, [sessionID, load]);

  // 产物登记信号：events 只在追加时换引用；只扫尾部 30 条。
  const artifactSignal = useSessionStore((s) => {
    const evs = s.events;
    for (let i = evs.length - 1, n = 0; i >= 0 && n < 30; i--, n++) {
      if (evs[i].type === 'artifact_registered') return evs[i].id;
    }
    return 0;
  });

  const baselineRef = useRef(0);
  useEffect(() => {
    baselineRef.current = 0;
  }, [sessionID]);

  useEffect(() => {
    if (!sessionID || !artifactSignal) return;
    if (baselineRef.current === 0) {
      // 首次观察到的信号是历史回放（打开会话即回放全部事件），只记基线不报新。
      baselineRef.current = artifactSignal;
      return;
    }
    if (artifactSignal === baselineRef.current) return;
    baselineRef.current = artifactSignal;
    setArrival((n) => n + 1);
    load(sessionID, true);
  }, [artifactSignal, sessionID, load]);

  const unread = useMemo(() => {
    const base = tsOf(seenAt);
    if (!seenAt || base === 0) return 0;
    return items.filter((a) => latestArtifactTs(a) > base).length;
  }, [items, seenAt]);

  const markSeen = useCallback(() => {
    if (!sessionID) return;
    const now = new Date().toISOString();
    lsSetString(seenKey(sessionID), now);
    setSeenAt(now);
  }, [sessionID]);

  const reload = useCallback(() => {
    if (sessionID) load(sessionID);
  }, [sessionID, load]);

  return { items, unread, loading, arrival, markSeen, reload };
}