// validate.ts -- pre-save checklists mirroring Go ValidateChainSteps / agents.ValidateGraph.


import type { ChainSpecVM, GraphCaseVM, GraphEdgeVM, GraphNodeVM, GraphWhenVM } from './types';
import {
  GRAPH_CASE_DEFAULT,
  GRAPH_JOINS,
  GRAPH_NODE_ID_RE,
  GRAPH_DEPTH_MAX,
  GRAPH_NODE_MAX,
  GRAPH_NODE_TYPES,
  GRAPH_ON_ERRORS,
  GRAPH_PORT_FAIL,
  GRAPH_PORT_OUT,
  graphEffectiveOnError,
  graphNodeType,
  CHAIN_REF_SLUG_RE,
  ARTIFACT_KEY_RE,
} from './types';


// ── 校验清单（Go ValidateChainSteps 镜像，路径格式逐字对齐：steps[2].then[0]）──

// ── 图模型校验清单（Go agents.ValidateGraph 镜像，问题文案逐字对齐）──
//
// 规则清单见 spec §5.2；服务端与控制台共用一条法律（后端是唯一法律，这里是保存前预检）。
// 文案逐条对齐 internal/agents/graph_v3.go 的 ValidateGraph / validateGraphNode。

// Go %q 的等价引号（普通标识符下与 Go 逐字一致；控制字符按 Go 惯例转义）。


// ── 图模型校验清单（Go agents.ValidateGraph 镜像，问题文案逐字对齐）──
//
// 规则清单见 spec §5.2；服务端与控制台共用一条法律（后端是唯一法律，这里是保存前预检）。
// 文案逐条对齐 internal/agents/graph_v3.go 的 ValidateGraph / validateGraphNode。

// Go %q 的等价引号（普通标识符下与 Go 逐字一致；控制字符按 Go 惯例转义）。
function goQuote(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t')}"`;
}

// 模板变量引用（Go varRefRe / ParseVarRefs）：{{ 路径 }}，路径段点分隔。


// 模板变量引用（Go varRefRe / ParseVarRefs）：{{ 路径 }}，路径段点分隔。
const VAR_REF_RE = /\{\{([^{}]+)\}\}/g;

export interface VarRefVM {
  raw: string; // 原始内文（去空白）
  path: string[]; // 点分路径段
}


export function parseVarRefs(tpl: string): VarRefVM[] {
  const out: VarRefVM[] = [];
  const re = new RegExp(VAR_REF_RE.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(tpl)) !== null) {
    const raw = m[1].trim();
    if (raw === '') continue;
    out.push({ raw, path: raw.split('.').map((s) => s.trim()) });
  }
  return out;
}

// 节点内全部模板引用（Go graphNodeVarRefs：instruction/message/prompt/reason/rollback/args）。


// 节点内全部模板引用（Go graphNodeVarRefs：instruction/message/prompt/reason/rollback/args）。
function graphNodeVarRefs(n: GraphNodeVM): VarRefVM[] {
  const refs: VarRefVM[] = [];
  refs.push(...parseVarRefs(n.instruction ?? ''));
  refs.push(...parseVarRefs(n.message ?? ''));
  refs.push(...parseVarRefs(n.prompt ?? ''));
  refs.push(...parseVarRefs(n.reason ?? ''));
  refs.push(...parseVarRefs(n.rollback ?? ''));
  // Go 侧遍历 map 顺序随机——这里按键排序，保证问题清单顺序确定（内容不变）
  for (const k of Object.keys(n.args ?? {}).sort()) {
    const v = (n.args ?? {})[k];
    if (typeof v === 'string') refs.push(...parseVarRefs(v));
  }
  return refs;
}

// 每个节点的祖先集（Go graphAncestors：自身不算；环图下结果无意义——环已单独报错）。


// 每个节点的祖先集（Go graphAncestors：自身不算；环图下结果无意义——环已单独报错）。
function graphAncestors(edges: GraphEdgeVM[], byID: Map<string, GraphNodeVM>): Map<string, Set<string>> {
  const anc = new Map<string, Set<string>>();
  for (const id of byID.keys()) anc.set(id, new Set<string>());
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of edges) {
      const target = anc.get(e.to);
      if (!target) continue;
      if (!target.has(e.from)) {
        target.add(e.from);
        changed = true;
      }
      for (const a of anc.get(e.from) ?? []) {
        if (!target.has(a)) {
          target.add(a);
          changed = true;
        }
      }
    }
  }
  return anc;
}

// 环检测（Go graphCycleNodes：Kahn 拓扑；返回残余入度>0 的节点序列，已排序）。


// 环检测（Go graphCycleNodes：Kahn 拓扑；返回残余入度>0 的节点序列，已排序）。
function graphCycleNodes(nodes: GraphNodeVM[], edges: GraphEdgeVM[]): string[] {
  const indeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) indeg.set(n.id, 0);
  for (const e of edges) {
    if (!indeg.has(e.from)) continue;
    if (!indeg.has(e.to)) continue;
    const list = adj.get(e.from) ?? [];
    list.push(e.to);
    adj.set(e.from, list);
    indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  }
  const queue = [...indeg.entries()].filter(([, d]) => d === 0).map(([id]) => id).sort();
  let seen = 0;
  while (queue.length > 0) {
    const cur = queue.shift() as string;
    seen++;
    for (const nxt of adj.get(cur) ?? []) {
      const d = (indeg.get(nxt) ?? 0) - 1;
      indeg.set(nxt, d);
      if (d === 0) {
        queue.push(nxt);
        queue.sort();
      }
    }
  }
  if (seen === indeg.size) return [];
  return [...indeg.entries()].filter(([, d]) => d > 0).map(([id]) => id).sort();
}

// 图的层数（拓扑深度）= 从入口到最深节点的**最长路径**节点数（Go graphDepth）。
//
// ⚠️ 环图上无定义（最长路径不存在）⇒ 返回 0（由环检测单独报错，深度不重复报）。
// 口径与执行期的波次调度一致（wave 逐层推进 ⇒ 层数 = 最长路径）——两侧口径必须
// 一致，否则「保存说 16 层、运行按 5 层腰斩」。


// 图的层数（拓扑深度）= 从入口到最深节点的**最长路径**节点数（Go graphDepth）。
//
// ⚠️ 环图上无定义（最长路径不存在）⇒ 返回 0（由环检测单独报错，深度不重复报）。
// 口径与执行期的波次调度一致（wave 逐层推进 ⇒ 层数 = 最长路径）——两侧口径必须
// 一致，否则「保存说 16 层、运行按 5 层腰斩」。
function graphDepth(nodes: GraphNodeVM[], edges: GraphEdgeVM[]): number {
  const indeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) indeg.set(n.id, 0);
  for (const e of edges) {
    if (!indeg.has(e.from)) continue;
    if (!indeg.has(e.to)) continue;
    const list = adj.get(e.from) ?? [];
    list.push(e.to);
    adj.set(e.from, list);
    indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  }
  let queue = [...indeg.entries()].filter(([, d]) => d === 0).map(([id]) => id).sort();
  let removed = 0;
  let depth = 0;
  while (queue.length > 0) {
    depth++;
    const next: string[] = [];
    for (const cur of queue) {
      removed++;
      for (const nxt of adj.get(cur) ?? []) {
        const d = (indeg.get(nxt) ?? 0) - 1;
        indeg.set(nxt, d);
        if (d === 0) next.push(nxt);
      }
    }
    next.sort();
    queue = next;
  }
  if (removed !== indeg.size) return 0; // 有环 ⇒ 深度无定义
  return depth;
}

// 入口节点（Go graphRoots：无入边者，按 id 排序）。


// 入口节点（Go graphRoots：无入边者，按 id 排序）。
function graphRoots(edges: GraphEdgeVM[], byID: Map<string, GraphNodeVM>): string[] {
  const inDeg = new Map<string, number>();
  for (const e of edges) inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
  const roots: string[] = [];
  for (const id of byID.keys()) if ((inDeg.get(id) ?? 0) === 0) roots.push(id);
  return roots.sort();
}

// 从入口出发的可达集（Go graphReachable）。


// 从入口出发的可达集（Go graphReachable）。
function graphReachable(edges: GraphEdgeVM[], roots: string[]): Set<string> {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const list = adj.get(e.from) ?? [];
    list.push(e.to);
    adj.set(e.from, list);
  }
  const reach = new Set<string>(roots);
  const queue = [...roots];
  while (queue.length > 0) {
    const cur = queue.shift() as string;
    for (const nxt of adj.get(cur) ?? []) {
      if (!reach.has(nxt)) {
        reach.add(nxt);
        queue.push(nxt);
      }
    }
  }
  return reach;
}

// 图模型条件判定域合法性（Go ValidateGraphWhen）：
// field 必须含 "."（变量路径，op 走通用词表）；v2 短名已退役。


// 图模型条件判定域合法性（Go ValidateGraphWhen）：
// field 必须含 "."（变量路径，op 走通用词表）；v2 短名已退役。
export function validateGraphWhen(w: GraphWhenVM): string {
  if (!w.field) return '判定域缺 field';
  if (w.pointer && !w.pointer.startsWith('/'))
    return `pointer ${goQuote(w.pointer)} 非法（RFC 6901：必须以 / 开头，如 /severity）`;
  // report：图模型里的「最近一份报告」整包判定域；其余必须走变量路径。
  if (w.field === 'report') {
    if (!w.pointer) return '判定域 report 需要 pointer（如 /severity；整包不可比较）';
    return validateGraphWhenOp(w.op);
  }
  if (!w.field.includes('.'))
    return `判定域 ${goQuote(w.field)} 必须引用变量路径（如 n1.output.confidence；v2 短名已退役）`;
  return validateGraphWhenOp(w.op);
}

function validateGraphWhenOp(op: string): string {
  switch (op) {
    case 'eq':
    case 'ne':
    case 'in':
    case 'contains':
      return '';
    default:
      return `变量路径判定域只支持 eq/ne/in/contains（实际 ${goQuote(op)}）`;
  }
}

// 单节点字段校验（Go validateGraphNode：规则与文案逐字同款）。


// 单节点字段校验（Go validateGraphNode：规则与文案逐字同款）。
export function validateGraphNode(n: GraphNodeVM, at: string): string[] {
  const probs: string[] = [];
  const t = graphNodeType(n);
  if (t !== 'agent' && n.skill !== undefined) probs.push(`${at}: skill 仅 agent 节点支持（钉扎技能须有执行者）`);
  switch (t) {
    case 'agent':
      if (!n.agent) probs.push(`${at}: agent 节点缺 agent`);
      else if (n.agent.startsWith('workflow/') || n.agent === 'ops-scheduler')
        probs.push(`${at}: 链步骤只能是叶子专家（禁 engine/workflow/ 前缀，治理闭环由平台衔接）`);
      // 钉技能时 instruction 可留空（技能即指令）
      if (!n.instruction && n.skill === undefined) probs.push(`${at}: agent 节点缺 instruction`);
      if (n.skill !== undefined && !n.skill) probs.push(`${at}: agent 节点 skill 缺 name`);
      break;
    case 'tool':
      if (!n.tool) probs.push(`${at}: tool 节点缺 tool（MCP 工具真名）`);
      break;
    case 'condition': {
      const cases = n.cases ?? [];
      if (cases.length === 0) probs.push(`${at}: condition 缺 cases（至少一条判定分支）`);
      let hasDefault = false;
      const seen = new Set<string>();
      for (const c of cases) {
        if (!c.id) {
          probs.push(`${at}: condition 存在缺 id 的 case`);
          continue;
        }
        if (seen.has(c.id)) probs.push(`${at}: condition case id ${goQuote(c.id)} 重复`);
        seen.add(c.id);
        if (c.id === GRAPH_CASE_DEFAULT) {
          hasDefault = true;
          continue;
        }
        if (c.when === undefined) {
          probs.push(`${at}: condition case ${goQuote(c.id)} 缺 when`);
          continue;
        }
        const p = validateGraphWhen(c.when);
        if (p) probs.push(`${at}: case ${goQuote(c.id)}: ${p}`);
      }
      if (cases.length > 0 && !hasDefault)
        probs.push(`${at}: condition 缺 default case（必须有兜底分支，否则条件不命中时无路可走）`);
      break;
    }
    case 'approval':
      if (!n.prompt) probs.push(`${at}: approval 缺 prompt（闸门问语）`);
      break;
    case 'notify':
      if (!n.message) probs.push(`${at}: notify 缺 message`);
      break;
    case 'chain':
      if (!(n.chain ?? '').trim()) probs.push(`${at}: chain 节点缺 chain（被引用链 slug）`);
      else if (!CHAIN_REF_SLUG_RE.test((n.chain ?? '').trim()))
        probs.push(`${at}: 子链 slug ${goQuote((n.chain ?? '').trim())} 非法（须 workflow/<名字>，小写字母/数字/._-/）`);
      break;
    case 'execute': {
      if (!(n.reason ?? '').trim()) probs.push(`${at}: execute 缺 reason（处置理由，审批卡/审计人读）`);
      const steps = n.steps ?? [];
      if (steps.length === 0) probs.push(`${at}: execute 缺 steps（预置命令至少一条）`);
      steps.forEach((cmd, j) => {
        if (!cmd.trim()) probs.push(`${at}: steps[${j}] 为空命令`);
      });
      break;
    }
    default:
      probs.push(`${at}: 非法节点类型 ${goQuote(n.type)}（${GRAPH_NODE_TYPES.join('|')}）`);
  }
  // 产物声明 / 依赖门（M4-D）：键形态与去重（跨节点一致性在 validateGraph 汇总）。
  probs.push(...validateArtifactKeys(n, at));
  // 错误策略与重试
  const eff = graphEffectiveOnError(n);
  if (!GRAPH_ON_ERRORS.includes(eff as (typeof GRAPH_ON_ERRORS)[number]))
    probs.push(`${at}: 非法 on_error ${goQuote(n.on_error ?? '')}（${GRAPH_ON_ERRORS.join('|')}）`);
  if (eff === 'default-value' && n.default_value === undefined)
    probs.push(`${at}: on_error=default-value 但缺 default_value`);
  if (n.retry) {
    if (n.retry.max_attempts < 1) probs.push(`${at}: retry.max_attempts 至少 1`);
    if (n.retry.max_attempts > 5) probs.push(`${at}: retry.max_attempts 上限 5（再多是配置事故不是容错设计）`);
    if (n.retry.backoff_ms < 0) probs.push(`${at}: retry.backoff_ms 不能为负`);
  }
  if ((n.timeout_sec ?? 0) < 0) probs.push(`${at}: timeout_sec 不能为负`);
  if (n.join && !GRAPH_JOINS.includes(n.join as (typeof GRAPH_JOINS)[number]))
    probs.push(`${at}: 非法 join ${goQuote(n.join)}（${GRAPH_JOINS.join('|')}）`);
  return probs;
}

// 图模型全量校验（Go ValidateGraph 镜像；问题清单顺序与 Go 一致）。


// 图模型全量校验（Go ValidateGraph 镜像；问题清单顺序与 Go 一致）。
// 产物键校验（Go validateArtifactKeys 镜像文案）。
export function validateArtifactKeys(n: GraphNodeVM, at: string): string[] {
  const probs: string[] = [];
  const check = (kind: 'produces' | 'needs', keys: string[] | undefined) => {
    if (!keys) return;
    const seen = new Set<string>();
    for (const raw of keys) {
      const k = (raw ?? '').trim();
      if (!k) {
        probs.push(`${at}: ${kind} 含空键`);
        continue;
      }
      if (!ARTIFACT_KEY_RE.test(k)) probs.push(`${at}: ${kind} 键 ${goQuote(k)} 非法（字母数字起头，允许 . _ / -，≤64）`);
      if (seen.has(k)) probs.push(`${at}: ${kind} 键 ${goQuote(k)} 重复`);
      seen.add(k);
    }
  };
  check('produces', n.produces);
  check('needs', n.needs);
  return probs;
}

// 图级依赖门静态判定（Go validateArtifactGraph 镜像）：need 的图内产者必须在该节点
// 祖先闭包里；无图内产者=外部产物（会话既有 artifact），不阻断。
export function validateArtifactGraph(nodes: GraphNodeVM[], edges: GraphEdgeVM[]): string[] {
  const byID = new Map(nodes.filter((n) => n.id).map((n) => [n.id, n]));
  const preds = new Map<string, string[]>();
  for (const e of edges) {
    if (!byID.has(e.from) || !byID.has(e.to)) continue;
    preds.set(e.to, [...(preds.get(e.to) ?? []), e.from]);
  }
  const ancestors = (id: string): Set<string> => {
    const out = new Set<string>();
    const stack = [...(preds.get(id) ?? [])];
    while (stack.length) {
      const cur = stack.pop() as string;
      if (out.has(cur) || cur === id) continue;
      out.add(cur);
      stack.push(...(preds.get(cur) ?? []));
    }
    return out;
  };
  const producers = new Map<string, Set<string>>();
  for (const n of nodes) {
    for (const k of n.produces ?? []) {
      const key = (k ?? '').trim();
      if (!key) continue;
      if (!producers.has(key)) producers.set(key, new Set());
      producers.get(key)?.add(n.id);
    }
  }
  const probs: string[] = [];
  nodes.forEach((n, i) => {
    if (!n.needs?.length) return;
    const anc = ancestors(n.id);
    for (const k of n.needs) {
      const key = (k ?? '').trim();
      if (!key) continue;
      const ps = producers.get(key);
      if (!ps || ps.size === 0) continue;
      let ok = false;
      for (const pid of ps) {
        if (pid !== n.id && anc.has(pid)) {
          ok = true;
          break;
        }
      }
      if (!ok) probs.push(`nodes[${i}](${n.id}): 依赖产物 ${goQuote(key)} 的图内产者不在上游（依赖门永不满足）`);
    }
  });
  return probs;
}

export function validateGraph(nodes: GraphNodeVM[], edges: GraphEdgeVM[]): string[] {
  const probs: string[] = [];
  // 节点索引
  const byID = new Map<string, GraphNodeVM>();
  nodes.forEach((n, i) => {
    const at = `nodes[${i}]`;
    if (!n.id) {
      probs.push(`${at}: 节点缺 id`);
      return;
    }
    if (!GRAPH_NODE_ID_RE.test(n.id))
      probs.push(`${at}: 节点 id ${goQuote(n.id)} 非法（只允许字母数字下划线连字符，1~64 字符）`);
    if (byID.has(n.id)) {
      probs.push(`${at}: 节点 id ${goQuote(n.id)} 重复`);
      return;
    }
    byID.set(n.id, n);
  });
  // 节点字段
  nodes.forEach((n, i) => {
    const at = n.id ? `nodes[${i}](${n.id})` : `nodes[${i}]`;
    probs.push(...validateGraphNode(n, at));
  });
  // 边：悬空边 / 自环
  const portEdges = new Map<string, Map<string, number>>();
  edges.forEach((e, i) => {
    const at = `edges[${i}]`;
    if (!e.from || !e.to) {
      probs.push(`${at}: 边缺 from/to`);
      return;
    }
    if (!byID.has(e.from)) probs.push(`${at}: 边源节点 ${goQuote(e.from)} 不存在`);
    if (!byID.has(e.to)) probs.push(`${at}: 边目标节点 ${goQuote(e.to)} 不存在`);
    if (e.from === e.to) probs.push(`${at}: 边自环（${goQuote(e.from)} → ${goQuote(e.to)}）`);
    const port = e.port || GRAPH_PORT_OUT;
    const byPort = portEdges.get(e.from) ?? new Map<string, number>();
    byPort.set(port, (byPort.get(port) ?? 0) + 1);
    portEdges.set(e.from, byPort);
  });
  // 端口合法性：condition 节点的边 port 必须命中某个 case id
  nodes.forEach((n, i) => {
    if (graphNodeType(n) !== 'condition') return;
    const at = `nodes[${i}](${n.id})`;
    const caseIDs = new Set((n.cases ?? []).map((c) => c.id));
    const ports = portEdges.get(n.id);
    if (!ports) return;
    // Go 侧遍历 map 顺序随机——这里按端口名排序，保证问题清单顺序确定（内容不变）
    for (const port of [...ports.keys()].sort()) {
      if (port === GRAPH_PORT_OUT || port === GRAPH_PORT_FAIL) continue; // out/fail 是通用端口
      if (!caseIDs.has(port))
        probs.push(`${at}: 出边端口 ${goQuote(port)} 未命中任何 case（可用 case: ${graphCaseIDs(n.cases ?? []).join(', ')}）`);
    }
  });
  // 死边族校验（批次四百二十，Go 侧 validateGraphDeadEdges 镜像）：
  // 运行期永不激活的边 ⇒ AND 汇聚不满足 ⇒ 下游 skip ⇒ **链静默截断**
  // （没有 error、没有 abort、终报显示「跑完了」）。三类：
  //   1. on_error=fail-branch 的节点没有 fail 出边；
  //   2. condition 的某个 case 没有出边；
  //   3. 端口写错（非 condition 节点带 case 端口 / condition 节点带 out 端口）。
  // 文案带边下标（edges[i]）——控制台靠这个前缀把问题定位到具体那条边。
  probs.push(...validateGraphDeadEdges(nodes, edges, portEdges));
  // 「不同 case 汇入同一节点」校验（批次四百三十一，Go 侧 validateGraphCaseMerge
  // 镜像）：AND 汇聚要求**全部**入边激活，而**未命中的 case 的出边永不激活**
  // ⇒ 两 case 汇入同一下游 ⇒ 该节点永远等不齐 ⇒ 运行期**静默截断**。
  probs.push(...validateGraphCaseMerge(nodes, edges, byID));
  // 环检测（Kahn 拓扑）
  const cyc = graphCycleNodes(nodes, edges);
  if (cyc.length > 0)
    probs.push(`图存在环：${cyc.join(' → ')}（链不接受回边——条件回边/重试环见路线 R5 独立批次）`);
  // 入口节点：⚠️ **允许多个**（批次四百三十一，用户拍板方案 B）：多个无入边节点 =
  // 并行起跑，正是 v2「链首 parallel」的图模型表达。
  // ⭐ 牙口未削弱：从「入口必须唯一」换成「**每个节点都必须从某个入口可达**」
  // （可达性本就从**全部** roots 出发）⇒ 孤立节点/不可达分支照样报。
  const roots = graphRoots(edges, byID);
  if (roots.length === 0) probs.push('图无入口节点（至少要有一个无入边的节点）');
  // 可达性
  const reachable = graphReachable(edges, roots);
  nodes.forEach((n, i) => {
    if (!n.id) return;
    if (!reachable.has(n.id)) probs.push(`nodes[${i}](${n.id}): 节点不可达（与任何入口都不连通）`);
  });
  // 变量引用可解析
  probs.push(...validateGraphVarRefs(nodes, edges, byID));
  // 节点预算
  if (nodes.length > GRAPH_NODE_MAX) probs.push(`节点总数 ${nodes.length} 超上限 ${GRAPH_NODE_MAX}`);
  // 层数（拓扑深度）预算（批次四百二十，Go 侧镜像）：校验期此前完全没有 ⇒
  // 一张 17 层的合法图能存能过校验、运行到第 17 波才被腰斩（「保存零提示、
  // 运行被腰斩」的隐形失败）。
  const depth = graphDepth(nodes, edges);
  if (depth > GRAPH_DEPTH_MAX) probs.push(`图层数（最长路径）${depth} 超上限 ${GRAPH_DEPTH_MAX}`);
  // 产物依赖门（M4-D）：图内产者必须在该节点上游。
  probs.push(...validateArtifactGraph(nodes, edges));
  return probs;
}

// 变量引用可解析性校验（Go validateGraphVarRefs）：
// 引用的首段若是节点 id，则该节点必须存在，且必须是引用者的上游。


// 变量引用可解析性校验（Go validateGraphVarRefs）：
// 引用的首段若是节点 id，则该节点必须存在，且必须是引用者的上游。
function validateGraphVarRefs(
  nodes: GraphNodeVM[],
  edges: GraphEdgeVM[],
  byID: Map<string, GraphNodeVM>,
): string[] {
  const probs: string[] = [];
  const anc = graphAncestors(edges, byID);
  nodes.forEach((n, i) => {
    const at = `nodes[${i}](${n.id})`;
    for (const ref of graphNodeVarRefs(n)) {
      const head = ref.path[0];
      if (!head || head === 'sys') continue;
      if (!byID.has(head)) {
        probs.push(`${at}: 变量 {{${ref.raw}}} 引用了不存在的节点 ${goQuote(head)}`);
        continue;
      }
      if (head === n.id) {
        probs.push(`${at}: 变量 {{${ref.raw}}} 引用了节点自身（自引用无意义）`);
        continue;
      }
      if (!anc.get(n.id)?.has(head))
        probs.push(
          `${at}: 变量 {{${ref.raw}}} 引用了非上游节点 ${goQuote(head)}（并行分支之间不可直接引用，请经汇聚节点取值）`,
        );
    }
    for (const c of n.cases ?? []) {
      if (!c.when?.field) continue;
      if (!c.when.field.includes('.')) continue; // 短名已退役；validateGraphWhen 已报
      const head = c.when.field.split('.')[0];
      if (!head || head === 'sys') continue;
      if (!byID.has(head)) {
        probs.push(`${at}: case ${goQuote(c.id)} 判定域 ${goQuote(c.when.field)} 引用了不存在的节点 ${goQuote(head)}`);
        continue;
      }
      if (!anc.get(n.id)?.has(head))
        probs.push(`${at}: case ${goQuote(c.id)} 判定域 ${goQuote(c.when.field)} 引用了非上游节点 ${goQuote(head)}`);
    }
  });
  return probs;
}

// 死边族校验（批次四百二十）——Go 侧 validateGraphDeadEdges 的镜像。
//
// 死边 = **运行期永不激活的边**：分支表达在边上（edge.port），端口没人监听
// ⇒ 该边永不激活 ⇒ AND 汇聚判定不满足 ⇒ 下游节点被 skip ⇒ 链**静默截断**
// （没有 error、没有 abort、终报显示「跑完了」）。
//
// ⭐ 校验期该拦的没拦，等于把一个当场就能说清的问题推到运行期变成「什么都没发生」。
// 三类：fail-branch 无 fail 出边 / case 无出边 / 端口写错。
//
// 文案与 Go 侧**逐字一致**（两源一条法律：Go internal/agents/graph_v3.go
// 的 validateGraphDeadEdges）——文案漂了没人知道，故判据逐字比对。
// 「不同 case 的出边不得汇入同一节点」校验（批次四百三十一；Go 侧
// validateGraphCaseMerge 镜像）。
//
// ⭐ 判据：节点**多条入边 = AND 汇聚**（等**全部**上游激活）+ **未命中的 case
// 其出边永不激活** ⇒ 同一节点被两个不同 case 指向 ⇒ 至少一条入边永不激活 ⇒
// 该节点永远等不齐 ⇒ 运行期被 skip ⇒ **静默截断**。
//
// 互斥口径：**(condition 节点, case id) 是一个「激活组」**——同组多条出边一起
// 激活（安全）；不同组互斥（一个 condition 只命中一个 case）。
// ⚠️ 普通节点的 out 边不参与（那表达的是条件分流，不是缺陷）；fail 端口同理。


// 死边族校验（批次四百二十）——Go 侧 validateGraphDeadEdges 的镜像。
//
// 死边 = **运行期永不激活的边**：分支表达在边上（edge.port），端口没人监听
// ⇒ 该边永不激活 ⇒ AND 汇聚判定不满足 ⇒ 下游节点被 skip ⇒ 链**静默截断**
// （没有 error、没有 abort、终报显示「跑完了」）。
//
// ⭐ 校验期该拦的没拦，等于把一个当场就能说清的问题推到运行期变成「什么都没发生」。
// 三类：fail-branch 无 fail 出边 / case 无出边 / 端口写错。
//
// 文案与 Go 侧**逐字一致**（两源一条法律：Go internal/agents/graph_v3.go
// 的 validateGraphDeadEdges）——文案漂了没人知道，故判据逐字比对。
// 「不同 case 的出边不得汇入同一节点」校验（批次四百三十一；Go 侧
// validateGraphCaseMerge 镜像）。
//
// ⭐ 判据：节点**多条入边 = AND 汇聚**（等**全部**上游激活）+ **未命中的 case
// 其出边永不激活** ⇒ 同一节点被两个不同 case 指向 ⇒ 至少一条入边永不激活 ⇒
// 该节点永远等不齐 ⇒ 运行期被 skip ⇒ **静默截断**。
//
// 互斥口径：**(condition 节点, case id) 是一个「激活组」**——同组多条出边一起
// 激活（安全）；不同组互斥（一个 condition 只命中一个 case）。
// ⚠️ 普通节点的 out 边不参与（那表达的是条件分流，不是缺陷）；fail 端口同理。
function validateGraphCaseMerge(
  nodes: GraphNodeVM[],
  edges: GraphEdgeVM[],
  byID: Map<string, GraphNodeVM>,
): string[] {
  const probs: string[] = [];
  // 目标节点 → 激活组集合（"condID/caseID"）
  const groups = new Map<string, Set<string>>();
  edges.forEach((e) => {
    const from = byID.get(e.from);
    if (!from || graphNodeType(from) !== 'condition') return;
    const port = e.port || GRAPH_PORT_OUT;
    if (port === GRAPH_PORT_OUT || port === GRAPH_PORT_FAIL) return; // 非 case 端口
    let g = groups.get(e.to);
    if (!g) {
      g = new Set<string>();
      groups.set(e.to, g);
    }
    g.add(`${e.from}/${port}`);
  });
  const reported = new Set<string>();
  edges.forEach((e, i) => {
    const g = groups.get(e.to);
    if (!g || g.size < 2 || reported.has(e.to)) return;
    const keys = [...g].sort();
    reported.add(e.to);
    probs.push(
      `edges[${i}](${e.from}→${e.to}): 不同 case 的出边汇入同一节点 ${e.to}（激活组 ${keys[0]} 与 ${keys[1]}）——` +
        `AND 汇聚要求全部入边激活，而未命中的 case 的出边永不激活 ⇒ 该节点永远等不齐` +
        `（静默截断）；请让每个 case 指向各自的下游`,
    );
  });
  return probs;
}


function validateGraphDeadEdges(
  nodes: GraphNodeVM[],
  edges: GraphEdgeVM[],
  portEdges: Map<string, Map<string, number>>,
): string[] {
  const probs: string[] = [];
  // 端口 → 边下标（端口非法类问题要点名「哪条边」）。
  const portEdgeIdx = new Map<string, Map<string, number>>();
  edges.forEach((e, i) => {
    if (!e.from) return;
    const port = e.port || GRAPH_PORT_OUT;
    const byPort = portEdgeIdx.get(e.from) ?? new Map<string, number>();
    if (!byPort.has(port)) byPort.set(port, i);
    portEdgeIdx.set(e.from, byPort);
  });
  nodes.forEach((n, i) => {
    if (!n.id) return;
    const at = `nodes[${i}](${n.id})`;
    const ports = portEdges.get(n.id);
    const isCond = graphNodeType(n) === 'condition';
    const idxOf = (port: string): number => portEdgeIdx.get(n.id)?.get(port) ?? 0;

    // 规则 3a：非 condition 节点的端口只能是 out / fail。
    if (!isCond && ports) {
      for (const port of [...ports.keys()].sort()) {
        if (port === GRAPH_PORT_OUT || port === GRAPH_PORT_FAIL) continue;
        probs.push(
          `edges[${idxOf(port)}]: ${at} 不是 condition 节点，出边端口 ${goQuote(port)} 永远不会被激活（可用端口: out、fail）`,
        );
      }
    }

    // 规则 1：fail-branch 节点必须有 fail 出边。
    if (graphEffectiveOnError(n) === 'fail-branch' && (ports?.get(GRAPH_PORT_FAIL) ?? 0) === 0) {
      probs.push(
        `${at}: on_error=fail-branch 但没有 fail 出边（该分支运行期无人监听，链会静默截断；请补一条 port=fail 的出边或改用其他错误策略）`,
      );
    }

    // 规则 2：condition 的每个 case 至少一条出边。
    if (isCond) {
      for (const c of n.cases ?? []) {
        if (!c.id) continue;
        if ((ports?.get(c.id) ?? 0) === 0) {
          probs.push(
            `${at}: case ${goQuote(c.id)} 无出边（该分支运行期无人监听，链会静默截断；请补一条 port=${c.id} 的出边）`,
          );
        }
      }
      // 规则 3b：condition 节点不能用 out 端口（运行期只激活命中的 case id）。
      if ((ports?.get(GRAPH_PORT_OUT) ?? 0) > 0) {
        probs.push(
          `edges[${idxOf(GRAPH_PORT_OUT)}]: ${at} 是 condition 节点，出边端口 ${goQuote(GRAPH_PORT_OUT)} 永远不会被激活（condition 按命中的 case id 出边；可用端口: 各 case id）`,
        );
      }
    }
  });
  return probs;
}

// case id 列表（Go graphCaseIDs：排序后逗号分隔，校验文案用）。


// case id 列表（Go graphCaseIDs：排序后逗号分隔，校验文案用）。
function graphCaseIDs(cases: GraphCaseVM[]): string[] {
  return cases.map((c) => c.id).sort();
}

// 图模型文档级校验入口（编辑器/画布用）。


// 图模型文档级校验入口（编辑器/画布用）。
export function validateGraphSpec(spec: ChainSpecVM): string[] {
  const probs = validateGraph(spec.nodes ?? [], spec.edges ?? []);
  // 子链自环（M4-C）：跨链环/深度由后端保存期递归检（前端只有单图视野）。
  if (spec.slug) {
    (spec.nodes ?? []).forEach((n, i) => {
      if (graphNodeType(n) === 'chain' && (n.chain ?? '').trim() === spec.slug) {
        probs.push(`nodes[${i}](${n.id}): 子链不能引用自身`);
      }
    });
  }
  return probs;
}

// 校验问题行 → 节点 id（"nodes[2](n3): ..." → "n3"），供清单点击定位画布节点。


// 校验问题行 → 节点 id（"nodes[2](n3): ..." → "n3"），供清单点击定位画布节点。
export function graphIssueNodeId(issue: string): string | null {
  const m = /^nodes\[\d+\]\(([^)]*)\)/.exec(issue);
  return m ? m[1] : null;
}

// 校验问题行 → 边下标（"edges[1]: ..." → 1），供清单点击定位画布边。


// 校验问题行 → 边下标（"edges[1]: ..." → 1），供清单点击定位画布边。
export function graphIssueEdgeIndex(issue: string): number | null {
  const m = /^edges\[(\d+)\]/.exec(issue);
  return m ? Number(m[1]) : null;
}
