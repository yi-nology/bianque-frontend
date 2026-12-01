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
): Promise<DecideView> {
  // 操作者身份服务端取自 JWT 上下文（operatorOf），请求体不再上报（D-2 遗留字段已撤）。
  // approvedSteps（批736）：部分放行步骤集（1-based）——非空=只放行所列步骤，
  // 未列步骤执行期确定性 SKIPPED；空/缺省=全量放行（现状语义）。
  // delegateTo（批C3/C6）：decision='delegate' 时的受委派人（校验链在后端
  // ApprovalSvc.Delegate：非空/≠委派人/单 pending/非 L4/目标持 PermApprovalDecide）。
  return post(`${BASE}/approvals/${encodeURIComponent(approvalID)}/decide`, {
    decision,
    note,
    confirm_phrase: confirmPhrase,
    scope: scope || '',
    ...(approvedSteps && approvedSteps.length > 0 ? { approved_steps: approvedSteps } : {}),
    ...(delegateTo ? { delegate_to: delegateTo } : {}),
  } satisfies Partial<DecideReq>);
}
