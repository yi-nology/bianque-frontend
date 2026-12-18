// 沙箱管理端点封装（LoopForge「沙箱管理」对齐）：状态快照 / 自检 / 闲置回收 / 会话销毁。
// 全部 admin-only（后端 PermSandboxManage 兜底）；类型=IDL 生成件（types/api/sandbox.ts）。
import type {
  DestroySandboxSessionReq,
  SandboxProbeView,
  SandboxReapView,
  SandboxStatusView,
} from '../types/api/sandbox';
import { BASE, get, post } from './client';

export function getSandboxStatus(): Promise<SandboxStatusView> {
  return get(`${BASE}/sandbox/status`);
}

export function probeSandbox(): Promise<SandboxProbeView> {
  return post(`${BASE}/sandbox/probe`, {});
}

export function reapSandboxSessions(): Promise<SandboxReapView> {
  return post(`${BASE}/sandbox/reap`, {});
}

export function destroySandboxSession(runKey: string): Promise<unknown> {
  const req: DestroySandboxSessionReq = { run_key: runKey };
  return post(`${BASE}/sandbox/sessions/destroy`, req);
}

export type { SandboxProbeView, SandboxReapView, SandboxSessionView, SandboxStatusView } from '../types/api/sandbox';
