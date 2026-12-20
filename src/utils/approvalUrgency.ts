// 审批紧急度纯函数（LoopForge 待我确认 Status Badge 对齐）：pending 单按 expires_at
// 剩余时间分三档——即将过期（<15min 红）/ 快过期（<1h 橙）/ 正常（不出徽标，零噪音）。
export function expiryUrgency(expiresAt: string): { label: string; color: string } | null {
  if (!expiresAt) return null;
  const remain = new Date(expiresAt).getTime() - Date.now();
  if (remain <= 0 || !Number.isFinite(remain)) return null;
  if (remain < 15 * 60_000) return { label: '即将过期', color: 'red' };
  if (remain < 60 * 60_000) return { label: '1 小时内过期', color: 'orange' };
  return null;
}
