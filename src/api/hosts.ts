// 目标机面端点：预检（ask-ops MCP 转发）+ 主机/集群建议（表单下拉数据源）。
// 类型单源：IDL 生成件（types/api，HostProbeView 在 sessions 域，idl/session.thrift）。
import type { HostProbeView, HostSuggestView } from '../types/api';
import { BASE, get } from './client';

export type { HostProbeReq, HostProbeView, HostSuggestItem, HostSuggestView } from '../types/api';

export function probeHost(host: string): Promise<HostProbeView> {
  const q = encodeURIComponent(host);
  return get<HostProbeView>(`${BASE}/hosts/probe?host=${q}`);
}

// suggestHosts 主机/集群建议：历史会话目标 + 记忆锚点 + SSH/kubeconfig 凭证实例名册
// （登录即可读；匿名 403 由全局 401 路径处置）。
export function suggestHosts(): Promise<HostSuggestView> {
  return get<HostSuggestView>(`${BASE}/hosts/suggest`);
}
