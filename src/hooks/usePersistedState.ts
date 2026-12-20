// usePersistedState —— 视图模式/筛选条件等 UI 状态的 localStorage 持久化单源
// （LoopForge 对齐：web/app.js 的 issueView/obsTab/obsScope 落 localStorage，重载保持）。
// 本仓 OverviewView 批158 已有同款 useState 惰性初始化 + 形状校验，抽成 hook 让各视图
// 一行接入，写回在 set 时同步落盘）。
import { useCallback, useState } from 'react';
import { lsGetString, lsSetString } from '../utils/localStorage';

export function usePersistedState<T extends string>(
  key: `bq.${string}`,
  fallback: T,
  valid: readonly T[],
): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    const raw = lsGetString(key);
    return raw !== null && (valid as readonly string[]).includes(raw) ? (raw as T) : fallback;
  });
  const set = useCallback(
    (v: T) => {
      setValue(v);
      lsSetString(key, v);
    },
    [key],
  );
  return [value, set];
}
