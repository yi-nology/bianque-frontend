// 链版本图的语义摘要（#9）：两版 spec_yaml → 节点/连线增删改清单。
//
// 只做**摘要**（id/标题级），不做逐字段 diff——完整逐字段差异仍由行级 YAML diff 承担。
// 解析失败（v2 旧模型/坏 YAML）不抛：返回 parseError，调用方降级为「仅文本 diff」。
import { parseChainSpec } from './chainGraph/parse';

export interface ChainSpecDiff {
  nodesAdded: string[];
  nodesRemoved: string[];
  nodesChanged: string[];
  edgesAdded: string[];
  edgesRemoved: string[];
  edgesChanged: string[];
  parseError?: string;
}

const nodeLabel = (n: { id: string; title?: string; agent?: string; type?: string }): string =>
  `${n.id}${n.title ? ` (${n.title})` : n.agent ? ` (${n.agent})` : ''}`;

const edgeKey = (e: { from: string; to: string }): string => `${e.from}→${e.to}`;

// 节点/连线按 id（连线按 source→target）对齐；同键内容变化归 changed。
// 数组顺序变化不算变化（YAML 手写顺序无业务含义）。
export function diffChainSpec(baseYaml: string, cmpYaml: string): ChainSpecDiff {
  const out: ChainSpecDiff = {
    nodesAdded: [], nodesRemoved: [], nodesChanged: [],
    edgesAdded: [], edgesRemoved: [], edgesChanged: [],
  };
  if (!baseYaml && !cmpYaml) return out;
  try {
    const base = parseChainSpec(baseYaml);
    const cmp = parseChainSpec(cmpYaml);
    const bNodes = new Map((base.nodes ?? []).map((n) => [n.id, n]));
    const cNodes = new Map((cmp.nodes ?? []).map((n) => [n.id, n]));
    for (const [id, n] of cNodes) {
      const prev = bNodes.get(id);
      if (!prev) out.nodesAdded.push(nodeLabel(n));
      else if (JSON.stringify(prev) !== JSON.stringify(n)) out.nodesChanged.push(nodeLabel(n));
    }
    for (const [id, n] of bNodes) if (!cNodes.has(id)) out.nodesRemoved.push(nodeLabel(n));

    const bEdges = new Map((base.edges ?? []).map((e) => [edgeKey(e), e]));
    const cEdges = new Map((cmp.edges ?? []).map((e) => [edgeKey(e), e]));
    for (const [k, e] of cEdges) {
      const prev = bEdges.get(k);
      if (!prev) out.edgesAdded.push(k);
      else if (JSON.stringify(prev) !== JSON.stringify(e)) out.edgesChanged.push(k);
    }
    for (const [k] of bEdges) if (!cEdges.has(k)) out.edgesRemoved.push(k);
  } catch (e) {
    out.parseError = e instanceof Error ? e.message : String(e);
  }
  return out;
}

// 摘要是否为空（无增删改）；parseError 时返回 false（让调用方显示降级提示）。
export function chainSpecDiffEmpty(d: ChainSpecDiff): boolean {
  return (
    d.nodesAdded.length + d.nodesRemoved.length + d.nodesChanged.length +
    d.edgesAdded.length + d.edgesRemoved.length + d.edgesChanged.length === 0
  );
}