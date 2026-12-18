// 需求自动派发触发端点封装（LoopForge 定时任务「LOOP 触发」对齐）：
// 列表 / 新建更新（按 team_id 作用域 upsert）/ 手动立即扫描 / 删除。
// 类型=IDL 生成件（types/api/requirements.ts）。
import type {
  DeleteRequirementTriggerReq,
  RequirementTriggerList,
  RequirementTriggerRunView,
  RequirementTriggerView,
  RunRequirementTriggerReq,
  UpsertRequirementTriggerReq,
} from '../types/api/requirements';
import { BASE, get, post } from './client';

export function listRequirementTriggers(): Promise<RequirementTriggerList> {
  return get(`${BASE}/requirement-triggers`);
}

export function upsertRequirementTrigger(req: UpsertRequirementTriggerReq): Promise<RequirementTriggerView> {
  return post(`${BASE}/requirement-triggers/upsert`, req);
}

export function runRequirementTriggerNow(id: number): Promise<RequirementTriggerRunView> {
  const req: RunRequirementTriggerReq = { id };
  return post(`${BASE}/requirement-triggers/${id}/run`, req);
}

export function deleteRequirementTrigger(id: number): Promise<unknown> {
  const req: DeleteRequirementTriggerReq = { id };
  return post(`${BASE}/requirement-triggers/${id}/delete`, req);
}

export type {
  RequirementTriggerList,
  RequirementTriggerRunView,
  RequirementTriggerView,
  UpsertRequirementTriggerReq,
} from '../types/api/requirements';
