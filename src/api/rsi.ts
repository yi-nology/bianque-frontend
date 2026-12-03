// RSI 改进任务端点封装（M5-C2，spec §7.3）：创建/列表/详情/推进四端点（全 admin）。
// 类型=IDL 生成件（rsi.ts），字段判据面在生产者（rsi.thrift 注释随生成搬运）。
import type { AdvanceRSIReq, CreateRSIReq, RSIList, RSITaskView } from '../types/api/rsi';
import { BASE, get, post } from './client';

export function listRSITasks(): Promise<RSIList> {
  return get(`${BASE}/rsi`);
}

export function getRSITask(taskID: number): Promise<RSITaskView> {
  return get(`${BASE}/rsi/${taskID}`);
}

export function createRSITask(req: CreateRSIReq): Promise<RSITaskView> {
  return post(`${BASE}/rsi`, req);
}

export function advanceRSITask(req: AdvanceRSIReq): Promise<RSITaskView> {
  return post(`${BASE}/rsi/${req.task_id}/advance`, req);
}

export type { RSITaskView };