// 主机/集群建议单源 hook：GET /hosts/suggest 懒拉 + 会话内 60s 缓存（主机名册缓变，
// 多表单同开不重复请求；in-flight 去重）。失败静默空清单——下拉降级为自由输入，与
// 后端「未装配源=空清单」同一降级语义。消费方=所有「主机名 / IP / 别名」输入位。
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DefaultOptionType } from 'antd/es/select';
import { suggestHosts, type HostSuggestItem } from '../api/hosts';

let cache: { at: number; data: { hosts: HostSuggestItem[]; clusters: string[] } } | null = null;
let inflight: Promise<{ hosts: HostSuggestItem[]; clusters: string[] }> | null = null;
const TTL = 60_000;

function load(): Promise<{ hosts: HostSuggestItem[]; clusters: string[] }> {
  if (cache && Date.now() - cache.at < TTL) return Promise.resolve(cache.data);
  if (inflight) return inflight;
  const p = suggestHosts()
    .then((r) => {
      const data = { hosts: r.hosts ?? [], clusters: r.clusters ?? [] };
      cache = { at: Date.now(), data };
      return data;
    })
    .finally(() => {
      inflight = null;
    });
  inflight = p;
  return p;
}

// SOURCE_PLAIN 建议来源人话词表（展示位后缀；未知来源回落原值）。
export const HOST_SOURCE_PLAIN: Record<string, string> = {
  credential: '凭据',
  session: '历史',
  memory: '记忆',
};

export interface HostOptions {
  hosts: HostSuggestItem[];
  clusters: string[];
  /** hostAutoOptions 主机 AutoComplete options（value=host，label=host）。 */
  hostAutoOptions: DefaultOptionType[];
  /** clusterOptions 集群 Select options。 */
  clusterOptions: DefaultOptionType[];
}

export function useHostOptions(enabled = true): HostOptions {
  const [data, setData] = useState<{ hosts: HostSuggestItem[]; clusters: string[] }>(() => cache?.data ?? { hosts: [], clusters: [] });
  const tried = useRef(false);
  useEffect(() => {
    if (!enabled || tried.current) return;
    tried.current = true;
    load()
      .then(setData)
      .catch(() => {
        /* 静默：下拉降级自由输入 */
      });
  }, [enabled]);
  return useMemo(() => {
    const hostAutoOptions: DefaultOptionType[] = data.hosts.map((h) => ({ value: h.host, label: h.host }));
    const clusterOptions: DefaultOptionType[] = data.clusters.map((c) => ({ value: c, label: c }));
    return { hosts: data.hosts, clusters: data.clusters, hostAutoOptions, clusterOptions };
  }, [data]);
}

// resetHostOptionsCache 测试缝：模块级缓存单测可清。
export function resetHostOptionsCache() {
  cache = null;
  inflight = null;
}
