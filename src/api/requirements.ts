// 需求端点封装（M2c，frontend issue #3）：八端点=列表/看板/详情/创建/更新/
// 交付/关联/解除关联/删除。Req 类型=IDL 生成件（ts-gen），字段判据面在生产者
//（与 sessions.ts 同款纪律：IDL 改字段 → 本文件编译红）。
import type {
  DeliveryAnalyticsView,
  CreateRequirementReq,
  DeleteRequirementReq,
  DispatchRequirementReq,
  DispatchRequirementView,
  LinkRequirementReq,
  RequirementActionView,
  RequirementBoard,
  RequirementList,
  RequirementView,
  UpdateRequirementReq,
  UnlinkRequirementReq,
} from '../types/api';
import { BASE, get, post } from './client';

// 列表查询（keyset 分页；cursor 空=首页；status/team/priority 空=不过滤）。
export interface ListRequirementsOpts {
  cursor?: string;
  limit?: number;
  status?: string;
  team?: string;
  priority?: string;
  // q 标题模糊搜索（服务端，大小写不敏感）；assignee 责任人精确；unassigned=只看未指派。
  q?: string;
  assignee?: string;
  unassigned?: boolean;
}

// 交付分析（LoopForge 统计·交付 Tab）：四段漏斗 + 负责人/来源/工作流下钻 + 明细。
export function getDeliveryAnalytics(days = 30): Promise<DeliveryAnalyticsView> {
  return get(`${BASE}/requirements/analytics?days=${days}`);
}

export function listRequirements(opts: ListRequirementsOpts = {}): Promise<RequirementList> {
  const q = new URLSearchParams();
  if (opts.cursor) q.set('cursor', opts.cursor);
  if (opts.limit) q.set('limit', String(opts.limit));
  if (opts.status) q.set('status', opts.status);
  if (opts.team) q.set('team', opts.team);
  if (opts.priority) q.set('priority', opts.priority);
  if (opts.q) q.set('q', opts.q);
  if (opts.unassigned) q.set('unassigned', '1');
  else if (opts.assignee) q.set('assignee', opts.assignee);
  const qs = q.toString();
  return get(`${BASE}/requirements${qs ? `?${qs}` : ''}`);
}

export function getRequirementBoard(): Promise<RequirementBoard> {
  return get(`${BASE}/requirements/board`);
}

export function getRequirement(requirementID: number): Promise<RequirementView> {
  return get(`${BASE}/requirements/${requirementID}`);
}

export function createRequirement(req: CreateRequirementReq): Promise<RequirementActionView> {
  return post(`${BASE}/requirements`, req);
}

// 手动（重新）派发绑定的工作流模板（M4 模板市场/新需求自动派发 LOOP，spec §6.3）：
// chain_slug 空=用需求绑定值；非空=换绑。input 空=需求标题；host 空=本机。
export function dispatchRequirement(
  requirementID: number,
  opts: { chain_slug?: string; input?: string; host?: string } = {},
): Promise<DispatchRequirementView> {
  const body = { requirement_id: requirementID, ...opts } satisfies Partial<DispatchRequirementReq>;
  return post(`${BASE}/requirements/${requirementID}/dispatch`, body);
}

export function updateRequirement(req: UpdateRequirementReq): Promise<RequirementActionView> {
  return post(`${BASE}/requirements/${req.requirement_id}/update`, req);
}

export function deliverRequirement(requirementID: number): Promise<RequirementActionView> {
  return post(`${BASE}/requirements/${requirementID}/deliver`, { requirement_id: requirementID });
}

export function linkRequirement(requirementID: number, sessionID: string): Promise<RequirementActionView> {
  const body = { requirement_id: requirementID, session_id: sessionID } satisfies Partial<LinkRequirementReq>;
  return post(`${BASE}/requirements/${requirementID}/link`, body);
}

export function unlinkRequirement(requirementID: number, sessionID: string): Promise<RequirementActionView> {
  const body = { requirement_id: requirementID, session_id: sessionID } satisfies Partial<UnlinkRequirementReq>;
  return post(`${BASE}/requirements/${requirementID}/unlink`, body);
}

export function deleteRequirement(requirementID: number, force = false): Promise<unknown> {
  const body = { requirement_id: requirementID, force } satisfies Partial<DeleteRequirementReq>;
  return post(`${BASE}/requirements/${requirementID}/delete`, body);
}

// 类型再导出（视图层复用；与 wire 单源）。
export type { RequirementView, RequirementBoard, RequirementList, DispatchRequirementView };
