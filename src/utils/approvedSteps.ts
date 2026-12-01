// approved_steps（批736 部分放行）两种形态的单源解析/归一（批C5 清偿挂账）：
// ① wire 已决回显：ApprovalView.approved_steps 是 JSON 串（thrift 无透传类型，
//    空=全量放行）→ parseApprovedSteps 供已决态回显（ApprovalCard + ApprovalsView 共用）；
// ② decide 提交：DecideReq.approved_steps 是 number[]，但「全选/全不选=全量放行」
//    语义上应回落 wire 缺省（undefined）而非显式全量列表 → normalizeSubmittedSteps
//    （替换批737 在 ApprovalCard 的内联排序逻辑，单源纪律）。

// 已决单的 approved_steps JSON 串 → 1-based 升序去重步骤集；空/坏串/非数组/非整数项 → []。
export function parseApprovedSteps(raw?: string): number[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const steps = parsed.filter((v): v is number => typeof v === 'number' && Number.isInteger(v));
    return [...new Set(steps)].sort((x, y) => x - y);
  } catch {
    return [];
  }
}

// 提交侧归一：全不选或全选 ⇒ undefined（=全量放行，wire 缺省语义）；部分子集 ⇒ 升序去重数组。
export function normalizeSubmittedSteps(selected: number[], total: number): number[] | undefined {
  const steps = [...new Set(selected)].sort((x, y) => x - y);
  // 全选等价全量：勾满 total 步时上报与缺省无差别 ⇒ 回落 undefined（勾选项只会来自
  // planSteps 1..total，长度判据即全选判据）
  if (total <= 0 || steps.length === 0 || steps.length >= total) return undefined;
  return steps;
}
