// 审批端点：详情 / 决策（L4 需 confirm_phrase 双确认）/ 列表（跨会话审批中心）。
import type {
  ApprovalListView,
  ApprovalView,
  DecideReq,
  DecideView,
} from '../types/api';
import { BASE, get, post } from './client';

export function getApproval(approvalID: string): Promise<ApprovalView> {
  return get(`${BASE}/approvals/${encodeURIComponent(approvalID)}`);
}

export function listApprovals(status: string, limit = 50, offset = 0): Promise<ApprovalListView> {
  const q = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (status) q.set('status', status);
  return get(`${BASE}/approvals?${q.toString()}`);
}

export function decide(
  approvalID: string,
  decision: 'approved' | 'rejected' | 'delegate',
  confirmPhrase: string,
  note: string,
  scope?: string,
  approvedSteps?: number[],
  delegateTo?: string,
  execute?: boolean,
): Promise<DecideView> {
  // 操作者身份服务端取自 JWT 上下文（operatorOf），请求体不再上报（D-2 遗留字段已撤）。
  // approvedSteps（批736）：部分放行步骤集（1-based）——非空=只放行所列步骤，
  // 未列步骤执行期确定性 SKIPPED；空/缺省=全量放行（现状语义）。
  // delegateTo（批C3/C6）：decision='delegate' 时的受委派人（校验链在后端
  // ApprovalSvc.Delegate：非空/≠委派人/单 pending/非 L4/目标持 PermApprovalDecide）。
  // execute（批F1 wire + 批F2 消费）：plan 档决策意图——true=批准并执行（引擎
  // ExecuteAndVerify）、false=仅认可方案（FinalizePlanOnly）；不带键=后端
  // deny-by-default 同 false。仅 request_type=plan 的 pending 单受理：非 plan 单传
  // true → 400+REQ_INVALID；delegate+execute 互斥 400（委派不是决策、意图无承载点），
  // delegate 调用路径恒不传。L4 双确认两击合同：approved 决策两击都带各自 execute
  // 值（第二击不带=意图丢弃 plan-only 收尾，后端两击契约测试钉死）。
  return post(`${BASE}/approvals/${encodeURIComponent(approvalID)}/decide`, {
    decision,
    note,
    confirm_phrase: confirmPhrase,
    scope: scope || '',
    ...(approvedSteps && approvedSteps.length > 0 ? { approved_steps: approvedSteps } : {}),
    ...(delegateTo ? { delegate_to: delegateTo } : {}),
    ...(execute !== undefined ? { execute } : {}),
  } satisfies Partial<DecideReq>);
}

// rework 审批退回重跑（#26，仅 chain_gate）：驳回当前闸门并以 targetNode 为起点续跑
// （后端复用上游已完成节点产物；权限面与 reject 同链）。沿用 decide 端点（decision=rework）。
export function rework(approvalID: string, targetNode: string, note: string): Promise<DecideView> {
  return post(`${BASE}/approvals/${encodeURIComponent(approvalID)}/decide`, {
    decision: 'rework',
    target_node: targetNode,
    note,
  } satisfies Partial<DecideReq>);
}
