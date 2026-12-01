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
  // 域钳制（批C5 fix M-2）：只保留 1..total 的整数（越界/非 1-based 项过滤），再判全选
  const steps = [...new Set(selected)]
    .filter((s) => Number.isInteger(s) && s >= 1 && s <= total)
    .sort((x, y) => x - y);
  // 全选等价全量：勾满 total 步时上报与缺省无差别 ⇒ 回落 undefined
  if (total <= 0 || steps.length === 0 || steps.length >= total) return undefined;
  return steps;
}

// L4 双确认提交门控（批C5 fix I-1）：首击（l4FirstAt 缺席）不携带子集——若首击落库
// 部分集而二击改选为全选/全不勾（归一 undefined），后端不会覆盖 ⇒ 首击旧子集永驻、
// 执行器按旧子集签发凭据（批737 已有「全不勾」同型缝隙，归一化后扩大到全选路径）。
// ⇒ 首击范围由后端缺省语义（全量）决定，二击（l4FirstAt 在场）的改选才生效落库；
//   非 L4 单击即终局，照常携带归一结果；驳回永不携带。
export function stepsToSubmit(opts: {
  decision: 'approved' | 'rejected';
  l4: boolean;
  l4FirstAt?: string;
  selected: number[];
  total: number;
}): number[] | undefined {
  if (opts.decision !== 'approved') return undefined;
  if (opts.l4 && !opts.l4FirstAt) return undefined; // L4 首击不带（I-1 缝隙根因）
  return normalizeSubmittedSteps(opts.selected, opts.total);
}
