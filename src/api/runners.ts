// 执行机器端点封装（M3-A，spec §5.1/§5A.6）：管理面四端点（list/create/update/delete）。
// 心跳面（POST /runner/heartbeat）是 Runner 机器认证通道，浏览器不消费——不在此暴露。
// 类型=IDL 生成件（runners.ts），字段判据面在生产者（与 requirements.ts 同款纪律）。
import type { CreateRunnerReq, CreateRunnerResp, RunnerList, RunnerView, UpdateRunnerReq } from '../types/api/runners';
import { BASE, get, post } from './client';

export function listRunners(): Promise<RunnerList> {
  return get(`${BASE}/runners`);
}

export function createRunner(req: CreateRunnerReq): Promise<CreateRunnerResp> {
  return post(`${BASE}/runners`, req);
}

export function updateRunner(req: UpdateRunnerReq): Promise<RunnerView> {
  return post(`${BASE}/runners/${req.runner_id}/update`, req);
}

export function deleteRunner(runnerID: number): Promise<unknown> {
  return post(`${BASE}/runners/${runnerID}/delete`, { runner_id: runnerID });
}

export type { RunnerView };