// 输入历史域（批H3 自 Composer.tsx 拆出）：会话级 localStorage 历史账本 + 翻查下标。
// histRef 持本会话历史，切会话即重载并退出翻查态；发送成功后的 syncHistory 重读
// 账本（与 composerSend 的入史纪律配套）。函数体逐字未动。
import { useEffect, useRef, useState } from 'react';
import { readHistory } from './composerSend';

export function useComposerHistory(sessionID?: string) {
  // 输入历史翻查（批三百）：histRef 持本会话历史，切会话即重载并退出翻查态。
  const histRef = useRef<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1); // -1=未在翻查（输入=当前编辑草稿）
  useEffect(() => {
    histRef.current = readHistory(sessionID);
    setHistIdx(-1);
  }, [sessionID]);
  const syncHistory = () => {
    histRef.current = readHistory(sessionID);
    setHistIdx(-1);
  };
  return { histRef, histIdx, setHistIdx, syncHistory };
}