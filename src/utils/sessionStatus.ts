// 会话终态判定单源（批次二百六十一）：sessionStore 实况观看门与 App 输入台 terminal 原为
// 两份字面量；目标待确认显示契约（终端态隐徽标/占位符——后端位保留作后续轮目标消解的
// 事实驱动，坏的是显示非语义）复用同一判定，收编为单源。
const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'cancelled', 'timed_out']);

export function isTerminalStatus(status?: string): boolean {
  return status !== undefined && TERMINAL_STATUSES.has(status);
}

// 待开轮（骨架会话，批673）：status=created 且无任何已准入输入的形态——后端
// dispatcher 认领条件含 EXISTS admitted 输入 ⇒ 此态**永不自动开跑**（Fork 空输入
// 即此形态）。此前前端把它渲染成「正在诊断」扫光+「专家即将就位·已等待 Xs」+
// 输入台锁在「补充信息」模式 ⇒ 用户无法开轮、后端等输入，闭环死锁（批671 回归实弹：
// sess-1124-funza7atd 卡 35 分钟）。
export function isPendingStart(status?: string): boolean {
  return status === 'created';
}
