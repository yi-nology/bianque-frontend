// 个人访问密钥（0.14.0，对齐 LoopForge「访问密钥」）：
// 登录用户自助创建/查看/撤销；明文只在创建响应出现一次，列表/撤销不回读。
// 类型单源：IDL 生成件（types/api，idl/access.thrift）——本模块只 re-export。
import type { AccessTokenList, CreateAccessTokenView } from '../types/api';
import { BASE, del, get, post } from './client';

export type { AccessTokenList, AccessTokenView, CreateAccessTokenView } from '../types/api';

// listAccessTokens 自己的密钥（后端按登录人过滤；limit 回落 50）。
export function listAccessTokens(limit = 50): Promise<AccessTokenList> {
  const q = new URLSearchParams({ limit: String(limit) });
  return get<AccessTokenList>(`${BASE}/access/tokens?${q.toString()}`);
}

// createAccessToken 创建（name ≤64；expires_in_days 1–365，缺省 30）。
export function createAccessToken(name: string, expiresInDays = 30): Promise<CreateAccessTokenView> {
  return post(`${BASE}/access/tokens`, { name, expires_in_days: expiresInDays });
}

// revokeAccessToken 撤销（幂等；只能撤自己的）。
export function revokeAccessToken(id: number): Promise<{ revoked: boolean }> {
  return del(`${BASE}/access/tokens/${id}`);
}