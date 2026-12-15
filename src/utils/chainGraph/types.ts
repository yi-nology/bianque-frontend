export interface ChainSpecVM {
  slug: string;
  name: string;
  description: string;
  // ── v3 图模型字段（v2 树模型已于批621 退役；version 仍保留在文档上=模型闸）──
  version?: number;
  nodes?: GraphNodeVM[];
  edges?: GraphEdgeVM[];
  // 路由字段（Go GraphDef 与 ChainDef 同源同义；v3 解析/回写要保真，丢了即数据损失）
  route_priority?: string;
  route_group?: string;
  route_keywords?: string[];
  symptoms?: string[];
  route_desc?: string;
}

// 节点类型全集（键域单源）：CHAIN_TYPE_META/图标表/面板表都以它为键——新增节点类型
// 在联合类型加一项后，META 漏登记、下游图标表漏配都会编译期报错（此前两表各自枚举
// 七类，漏一处即画布/菜单静默无图标或「未知类型」）。
export type ChainNodeType = 'agent' | 'tool' | 'condition' | 'approval' | 'notify' | 'execute' | 'chain' | 'parallel';

export interface ChainTypeMeta {
  label: string;
  color: string;
  desc: string;
}

// 七类节点元数据：label 术语与后端校验文案同源（平台管理组词汇准确性优先，不人话化）。
export const CHAIN_TYPE_META: Record<ChainNodeType, ChainTypeMeta> = {
  agent: { label: '专家', color: '#5b8ff6', desc: '叶子专家委派' },
  tool: { label: '工具', color: '#36cfc9', desc: '只读 MCP 工具' },
  condition: { label: '条件', color: '#faad14', desc: '确定性分支判定' },
  approval: { label: '闸门', color: '#9254de', desc: '人工审批闸门' },
  notify: { label: '通知', color: '#3fb950', desc: 'IM 通知' },
  execute: { label: '处置', color: '#ff4d4f', desc: '预置命令处置（必过审批）' },
  chain: { label: '子链', color: '#13c2c2', desc: '嵌套调用另一条图模型链' },
  parallel: { label: '并行', color: '#f759ab', desc: '并发只读子图' },
};

// 动态键访问（YAML 手编的 step.type 可能是任意串）：查表 miss 回 undefined 由调用方兜底。
export function chainTypeMeta(t: string): ChainTypeMeta | undefined {
  return (CHAIN_TYPE_META as Record<string, ChainTypeMeta>)[t];
}

// ── 图模型视图模型（v3，镜像 Go agents.GraphDef/GraphNode/GraphEdge/GraphCase/GraphRetry）──
//
// 字段名与 yaml tag 逐字对齐 internal/agents/graph_v3.go——后端是唯一法律，这里是镜像。
// 节点 id 是稳定锚点（画布 id / 事件 / 续跑锚点同一口径），插删节点不漂移。

export interface GraphWhenVM {
  field: string;
  op: string;
  value: unknown;
  // JSON Pointer（RFC 6901，如 /severity）：非空时先按 field 取值再下钻。
  // 图模型习惯 field=n1.output.json（上游报告整包）+ pointer=/severity。
  pointer?: string;
}

export interface GraphCaseVM {
  id: string; // = 边的 port 名（条件节点出边必须命中某个 case id）
  when?: GraphWhenVM; // 缺省=兜底 case（Go GraphCase.When == nil）
}

export interface GraphRetryVM {
  max_attempts: number;
  backoff_ms: number;
}

export interface GraphNodeVM {
  id: string;
  type: string; // agent|tool|condition|approval|notify|execute|chain（解析时归一，缺省=agent）
  title?: string;
  agent?: string;
  instruction?: string;
  skill?: string; // 钉扎技能名（YAML 裸串或 {name,version} 双形态，同 v2）
  skill_version?: string;
  tool?: string;
  chain?: string; // 子链节点：被引用链 slug（workflow/...）
  args?: Record<string, unknown>;
  cases?: GraphCaseVM[];
  prompt?: string;
  message?: string;
  reason?: string;
  steps?: string[];
  rollback?: string;
  produces?: string[]; // 产物声明（M4-D）：成功后登记到会话链产物声明表
  needs?: string[]; // 依赖门：启动前必须已存在的产物键（声明 ∪ 会话产物标题）
  on_error?: string; // terminate|continue-on-error|default-value|fail-branch
  default_value?: unknown;
  retry?: GraphRetryVM;
  timeout_sec?: number;
  join?: string; // all|any（多入边汇聚规则；缺省 all）
  // 画布手工位置（LoopForge 对位）：存在即覆盖自动布局；缺省=按拓扑自动排。
  // 后端 GraphNode 不认此键（yaml.Unmarshal 非 strict 会忽略），只影响控制台画布。
  position?: { x: number; y: number };
}

export interface GraphEdgeVM {
  from: string;
  to: string;
  port?: string; // 缺省=out；condition 节点出边必须命中某个 case id
  // 边级条件（#27）：与 condition case 同一判定域；命中才激活该边。
  when?: GraphWhenVM;
  // 兜底边：同端口所有条件边未命中时才激活；与 when 互斥。
  default?: boolean;
}

// 图模型版本闸（与 Go agents.GraphVersion 同值）：顶层 version ≥ 3 走图模型。
export const GRAPH_VERSION = 3;
// 图模型节点预算上限（Go agents.GraphNodeMax）。
export const GRAPH_NODE_MAX = 20;
// 图模型层数（拓扑深度）预算上限（Go agents.GraphDepthMax）。
//
// ⭐ 与节点上限**同源同义**（批次四百二十）：执行期一直有深度闸，校验期此前
// **完全没有** ⇒ 一张 17 层的合法图能存能过校验、运行到第 17 波才被腰斩
// （「保存零提示、运行被腰斩」的隐形失败）。现在校验期也查。
export const GRAPH_DEPTH_MAX = 16;
// 节点 id 字符集（Go graphNodeIDRe）：[A-Za-z0-9_-]{1,64}
export const GRAPH_NODE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
// 产物键形态（Go ArtifactKeyRe）：字母数字起头，允许 . _ / -，1~64 字符。
export const ARTIFACT_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/;
// 子链引用 slug 形态（Go ValidChainRefSlug）：workflow/<seg>[/<seg>…]。
export const CHAIN_REF_SLUG_RE = /^workflow\/[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/;
// 图模型节点类型全集（Go GraphNode* 常量；parallel 在 v3 退役）。
export const GRAPH_NODE_TYPES = ['agent', 'tool', 'condition', 'approval', 'notify', 'execute', 'chain'] as const;
// 节点级错误策略全集（Go ErrPolicy* 常量）。
export const GRAPH_ON_ERRORS = ['terminate', 'continue-on-error', 'default-value', 'fail-branch'] as const;
// 多入边汇聚规则（Go GraphJoin* 常量）：all=全部入边激活（缺省），any=任一激活。
export const GRAPH_JOINS = ['all', 'any'] as const;
// 通用端口（Go GraphPortOut / GraphPortFail）：out=普通出边，fail=错误分支端口。
export const GRAPH_PORT_OUT = 'out';
export const GRAPH_PORT_FAIL = 'fail';
// 兜底 case id（Go GraphCaseDefault）：condition 节点必须存在。
export const GRAPH_CASE_DEFAULT = 'default';

// 图模型节点类型归一（Go GraphNode.GraphNodeType：type 缺省 agent）。
export function graphNodeType(n: GraphNodeVM): string {
  return n.type || 'agent';
}

// 节点实际生效的错误策略（Go GraphNode.EffectiveOnError：显式优先，缺省按类型给）。
// 缺省表：agent/tool/notify = continue-on-error（v2 语义）；condition/approval/execute = terminate。
export function graphEffectiveOnError(n: GraphNodeVM): string {
  if (n.on_error) return n.on_error;
  const t = graphNodeType(n);
  if (t === 'condition' || t === 'approval' || t === 'execute') return 'terminate';
  return 'continue-on-error';
}

// 文档是不是图模型（顶层 version ≥ 3）——与后端 ParseChainDefYAML 的分派口径一致。
export function isGraphSpec(spec: ChainSpecVM): boolean {
  return (spec.version ?? 0) >= GRAPH_VERSION;
}

