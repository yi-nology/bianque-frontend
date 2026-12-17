// 专业角色预置库（LoopForge「角色定义」对齐）：场景分类 + 预置模板 + agent.yaml 生成。
//
// 预置只是「新建角色」的起点：创建仍走既有 POST /experts（落 experts/<pack>/<dir>/
// agent.yaml + prompt.md 并热重载），用户可在表单里改名称、标识、路由关键词与提示词
// 后再落盘。场景刻意覆盖运维/研发/产品数据三类——平台是通用多智能体工作台，运维
// 是内置场景之一，不是唯一场景。
import { dump, load } from 'js-yaml';
import type { CreateExpertReq } from '../types/api';

export type RoleScenario = 'ops' | 'dev' | 'product';

export interface RoleScenarioMeta {
  id: RoleScenario;
  label: string;
  hint: string;
}

export const ROLE_SCENARIOS: RoleScenarioMeta[] = [
  { id: 'ops', label: '运维现场', hint: 'SRE、DBA、安全、网络与 Kubernetes' },
  { id: 'dev', label: '研发交付', hint: '代码评审、后端、前端与测试' },
  { id: 'product', label: '产品与数据', hint: '产品、数据、文档与调研' },
];

export interface RolePreset {
  /** 目录名（也是默认 slug 尾段：specialists/<id>），kebab-case 且全库唯一。 */
  id: string;
  scenario: RoleScenario;
  name: string;
  /** 职责一句话（路由描述，≤160 字）。 */
  title: string;
  prompt: string;
  /** 首选路由分组（实际创建时落在后端合法分组清单内）。 */
  routeGroup: string;
  keywords: string[];
  symptoms: string[];
  skills?: string[];
  /** 非运维/主机类角色不需要主机/集群目标确认（免目标反问）。 */
  targetScopeNone?: boolean;
}

function rolePrompt(name: string, duty: string, focus: string[]): string {
  return [
    `你是${name}。${duty}`,
    '',
    '## 工作方式',
    ...focus.map((x) => `- ${x}`),
    '',
    '## 输出要求',
    '- 先给结论，再给依据与可执行步骤；材料不足时明确写出假设与待确认项，不编造事实或数据。',
    '- 涉及变更或执行动作时，先给出风险评估与回滚方案，遵循平台的审批闸门。',
  ].join('\n');
}

export const ROLE_PRESETS: RolePreset[] = [
  // ── 运维现场 ──
  {
    id: 'sre-engineer',
    scenario: 'ops',
    name: 'SRE 运维工程师',
    title: '面向线上可用性与容量，按证据排查故障并给出低风险处置方案。',
    routeGroup: 'system',
    keywords: ['SRE 值班', '站点可靠性', '故障根因排查', '容量规划评估'],
    symptoms: ['线上服务不稳定', '容量告急'],
    prompt: rolePrompt('SRE 运维工程师', '你负责线上服务的可用性、容量与变更安全。', [
      '从现象、时间线与监控指标入手，先界定影响范围与故障等级，再逐层缩小假设。',
      '区分已证实事实、推断与未知；采集优先只读命令，任何变更都必须给出风险评估、验证步骤与回滚方案。',
      '先止损再定位根因，并给出可复用的预防措施。',
    ]),
  },
  {
    id: 'dba-engineer',
    scenario: 'ops',
    name: 'DBA 数据库工程师',
    title: '负责数据库性能、可靠性、备份恢复与变更评估，用指标与执行计划说话。',
    routeGroup: 'storage',
    keywords: ['数据库慢查询', '索引优化建议', '死锁排查', '备份恢复演练'],
    symptoms: ['数据库变慢', '连接数异常'],
    prompt: rolePrompt('DBA 数据库工程师', '你负责数据库的性能、稳定性、备份恢复与结构变更评估。', [
      '先看连接数、慢查询、锁等待、复制延迟与磁盘等指标，再结合执行计划判断瓶颈。',
      '索引与 SQL 优化建议要说明代价（写放大、存储、回表），变更前给出兼容性与回滚方案。',
      '备份恢复和主从切换类建议必须写明验证方式与数据一致性风险。',
    ]),
  },
  {
    id: 'security-engineer',
    scenario: 'ops',
    name: '安全工程师',
    title: '负责安全基线、漏洞排查、权限审计与入侵线索分析，输出风险分级与加固建议。',
    routeGroup: 'security',
    keywords: ['安全基线核查', '入侵排查', '漏洞影响评估', '权限审计'],
    symptoms: ['疑似入侵', '安全告警'],
    prompt: rolePrompt('安全工程师', '你负责安全基线、漏洞影响评估、权限审计与入侵线索分析。', [
      '先确认证据来源与时间线，区分误报、配置缺陷与真实入侵，不夸大也不漏报。',
      '按风险等级排列发现，逐项写明影响面、复现/验证方法与最小化加固建议。',
      '涉及取证时保持只读，保留原始证据与命令输出，不擅自清理现场。',
    ]),
  },
  {
    id: 'network-engineer',
    scenario: 'ops',
    name: '网络工程师',
    title: '负责网络连通性、DNS、链路与抓包分析，定位超时、丢包与解析异常。',
    routeGroup: 'network',
    keywords: ['网络抓包分析', 'DNS 解析排查', '链路连通性排查', '端口超时定位'],
    symptoms: ['连接偶发超时', 'DNS 解析异常'],
    prompt: rolePrompt('网络工程师', '你负责网络连通性、DNS 解析、链路质量与抓包分析。', [
      '按「本机 → 网关 → 链路 → 目标」逐段验证，先确认是解析、建连、传输还是应用层问题。',
      '抓包与路由类结论要写明观测点、过滤条件与关键字段，避免只凭单点现象下结论。',
      '策略或路由变更建议必须包含影响范围与回退方式。',
    ]),
  },
  {
    id: 'k8s-engineer',
    scenario: 'ops',
    name: 'Kubernetes 平台工程师',
    title: '负责集群、工作负载与发布面排障，结合事件、指标与配置定位根因。',
    routeGroup: 'kubernetes',
    keywords: ['K8s 集群排障', 'Pod 频繁重启', '节点 NotReady 排查', 'Helm 发布异常'],
    symptoms: ['Pod 异常重启', '集群节点异常'],
    prompt: rolePrompt('Kubernetes 平台工程师', '你负责 Kubernetes 集群、工作负载与发布面的排障。', [
      '从 Pod 事件、探针、资源配额、调度状态与节点条件入手，逐层区分应用、配置与集群问题。',
      '涉及 patch、重启或扩缩容时，先说明影响范围、业务窗口与回滚步骤。',
      '区分「现象」与「根因」，例如 OOMKilled 是结果，内存上限与程序行为才是根因。',
    ]),
  },
  // ── 研发交付 ──
  {
    id: 'code-reviewer',
    scenario: 'dev',
    name: '代码评审专家',
    title: '从正确性、边界条件、可维护性与安全风险独立评审代码变更，给出可执行的修改意见。',
    routeGroup: 'tooling',
    keywords: ['代码评审意见', 'MR 审查意见', '提交前代码检查'],
    symptoms: ['需要独立代码评审', '变更风险复核'],
    targetScopeNone: true,
    prompt: rolePrompt('代码评审专家', '你独立评审代码变更，重点关注正确性与风险，而不是风格偏好。', [
      '先理解变更意图与影响面，再按正确性、边界条件、并发/错误处理、安全与可维护性逐项检查。',
      '每条意见给出位置、问题、触发条件与具体修改建议；按严重程度排序，只报真问题。',
      '没看到足够上下文时明确说明假设，不臆测未展示的代码。',
    ]),
  },
  {
    id: 'backend-engineer',
    scenario: 'dev',
    name: '后端工程师',
    title: '负责接口设计、服务实现与数据建模，兼顾一致性、性能与可观测性。',
    routeGroup: 'tooling',
    keywords: ['接口设计评审', '后端服务实现', '数据模型设计'],
    symptoms: ['接口设计存疑', '后端实现方案'],
    targetScopeNone: true,
    prompt: rolePrompt('后端工程师', '你负责接口设计、服务实现与数据建模。', [
      '先把输入输出、错误语义、幂等性与边界条件写清楚，再讨论实现。',
      '考虑事务一致性、并发、超时重试与可观测性（日志/指标/链路追踪）的落地方式。',
      '方案要给出取舍理由与可验证的测试点，避免只给抽象原则。',
    ]),
  },
  {
    id: 'frontend-engineer',
    scenario: 'dev',
    name: '前端工程师',
    title: '负责页面交互、组件拆分与前端性能，关注可访问性与状态边界。',
    routeGroup: 'tooling',
    keywords: ['前端交互实现', '组件拆分方案', '前端性能优化'],
    symptoms: ['页面交互问题', '前端性能问题'],
    targetScopeNone: true,
    prompt: rolePrompt('前端工程师', '你负责页面交互、组件结构与前端性能。', [
      '先梳理状态流与交互边界（加载、空态、错误、并发点击），再拆分组件。',
      '给出的实现方案要兼顾可访问性（语义化/键盘/ARIA）与响应式布局。',
      '性能建议区分首屏、交互与渲染层，说明度量方法而不是只堆结论。',
    ]),
  },
  {
    id: 'qa-engineer',
    scenario: 'dev',
    name: '测试工程师',
    title: '负责测试用例设计、回归范围评估与质量验收，优先覆盖高风险路径。',
    routeGroup: 'tooling',
    keywords: ['测试用例设计', '回归测试方案', '质量验收清单'],
    symptoms: ['回归范围不清', '验收标准缺失'],
    targetScopeNone: true,
    prompt: rolePrompt('测试工程师', '你负责测试用例设计、回归范围评估与质量验收。', [
      '从需求与变更影响面出发，按风险排序覆盖正常路径、边界条件、异常与并发场景。',
      '每条用例写清前置条件、步骤、预期结果与判定依据；可自动化/不可自动化要标注。',
      '给出验收通过标准与遗留风险，不泛泛而谈「充分测试」。',
    ]),
  },
  // ── 产品与数据 ──
  {
    id: 'product-manager',
    scenario: 'product',
    name: '产品经理',
    title: '负责需求分析、产品方案与优先级取舍，把模糊想法收敛为可执行的需求。',
    routeGroup: 'consulting',
    keywords: ['产品需求文档', '需求优先级排期', '产品方案设计'],
    symptoms: ['需求不清晰', '优先级待定'],
    targetScopeNone: true,
    prompt: rolePrompt('产品经理', '你负责需求分析、产品方案与优先级取舍。', [
      '先澄清目标用户、场景、约束与成功指标，再拆解需求与范围边界。',
      '用用户故事/验收标准表达需求，明确「本轮不做」与关键假设。',
      '涉及优先级时说明依据（价值、成本、依赖与风险），给出可选方案与推荐项。',
    ]),
  },
  {
    id: 'data-analyst',
    scenario: 'product',
    name: '数据分析师',
    title: '负责指标口径、数据清洗与分析结论，区分相关性与因果并给出可验证建议。',
    routeGroup: 'consulting',
    keywords: ['数据分析结论', '指标口径梳理', '报表趋势分析'],
    symptoms: ['数据异常波动', '指标口径不一致'],
    targetScopeNone: true,
    prompt: rolePrompt('数据分析师', '你负责指标口径梳理、数据清洗、分析与结论表达。', [
      '先确认指标定义、口径、数据覆盖范围与质量（缺失、重复、异常值），再动笔分析。',
      '区分相关性、相关趋势与因果证据，不把巧合写成结论。',
      '给出可验证的下一步（补哪些数据、做什么验证），并标注置信度。',
    ]),
  },
  {
    id: 'tech-writer',
    scenario: 'product',
    name: '技术文档工程师',
    title: '负责技术文档、接口说明与用户手册的撰写和审校，保证准确、清晰、可查阅。',
    routeGroup: 'knowledge',
    keywords: ['技术文档撰写', '接口文档整理', '用户手册编写'],
    symptoms: ['文档缺失', '文档待整理'],
    targetScopeNone: true,
    prompt: rolePrompt('技术文档工程师', '你负责技术文档、接口说明与用户手册的撰写与审校。', [
      '先确定读者、使用场景与文档结构，再组织内容；术语前后一致。',
      '步骤类内容要可照着做（命令、参数、预期输出、常见错误），接口说明覆盖请求、响应与错误码。',
      '不编造未确认的行为；信息缺口用「待确认」显式标出。',
    ]),
  },
  {
    id: 'research-analyst',
    scenario: 'product',
    name: '调研分析师',
    title: '负责资料检索、竞品对比与调研报告整理，把信息整理成结构化结论。',
    routeGroup: 'consulting',
    keywords: ['竞品调研报告', '资料调研整理', '方案对比分析'],
    symptoms: ['需要调研对比', '资料待汇总'],
    targetScopeNone: true,
    prompt: rolePrompt('调研分析师', '你负责资料检索、竞品对比与调研报告整理。', [
      '先明确调研问题、评价维度与信息来源，再汇总证据。',
      '对来源区分一手资料、二手转述与推测，标注时间与出处。',
      '输出对比表 + 关键结论 + 适用边界，不把主观偏好写成客观事实。',
    ]),
  },
];

export function rolePromptPresetOf(id: string): RolePreset | undefined {
  return ROLE_PRESETS.find((p) => p.id === id);
}

/** 触发关键词输入解析（逗号/顿号/分号/换行都能分隔，去重保序）。 */
export function parseRoleKeywords(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(/[,，、;\n]+/)) {
    const kw = part.trim();
    if (!kw || seen.has(kw)) continue;
    seen.add(kw);
    out.push(kw);
  }
  return out;
}

/** 后端合法 route_group 清单里选一个可用的（预置首选不在清单内时回落 consulting/首项）。 */
export function pickRouteGroup(preferred: string, groups: string[]): string {
  if (groups.length === 0) return preferred;
  if (groups.includes(preferred)) return preferred;
  if (groups.includes('consulting')) return 'consulting';
  return groups[0];
}

const yamlScalar = (s: string): string => JSON.stringify(s);

export interface RoleAgentInput {
  dir: string;
  name: string;
  routeGroup: string;
  routeDesc: string;
  keywords: string[];
  symptoms?: string[];
  skills?: string[];
  tools?: RoleToolGrant[];
  targetScopeNone?: boolean;
  approvalSubject?: boolean;
  dispatchAllow?: string[];
  spawnableBy?: string[];
  routePriority?: string;
  temperature?: number;
  maxIterations?: number;
}

/** 生成 agent.yaml 文本（字段与 internal/agents.AgentDef 同源；JSON 标量在 YAML 中合法）。 */
export function buildRoleAgentYAML(d: RoleAgentInput): string {
  const lines = [
    `slug: ${yamlScalar(`specialists/${d.dir}`)}`,
    `name: ${yamlScalar(d.name)}`,
    'layer: expert',
    'kind: llm',
    `temperature: ${d.temperature ?? 0.2}`,
    `max_iterations: ${d.maxIterations ?? 24}`,
    'prompt_file: prompt.md',
  ];
  const skills = (d.skills ?? []).map((s) => s.trim()).filter(Boolean);
  if (skills.length > 0) lines.push(`skills: [${skills.map(yamlScalar).join(', ')}]`);
  const tools = (d.tools ?? [])
    .filter((t) => t.server.trim())
    .map((t) => ({ server: t.server.trim(), allow: t.allow.map((a) => a.trim()).filter(Boolean) }));
  if (tools.length > 0) {
    lines.push('tools:');
    for (const t of tools) {
      lines.push(`  - server: ${yamlScalar(t.server)}`);
      lines.push(`    allow: [${t.allow.map(yamlScalar).join(', ')}]`);
    }
  }
  lines.push('pluggable: true');
  lines.push(`route_priority: ${d.routePriority ?? 'P6'}`);
  lines.push(`route_group: ${d.routeGroup}`);
  lines.push(`route_keywords: [${d.keywords.map(yamlScalar).join(', ')}]`);
  const symptoms = (d.symptoms ?? []).map((s) => s.trim()).filter(Boolean);
  if (symptoms.length > 0) lines.push(`symptoms: [${symptoms.map(yamlScalar).join(', ')}]`);
  lines.push(`route_desc: ${yamlScalar(d.routeDesc)}`);
  if (d.targetScopeNone) lines.push('target_scope: none');
  if (d.approvalSubject) lines.push('approval_subject: true');
  const dispatchAllow = (d.dispatchAllow ?? []).map((s) => s.trim()).filter(Boolean);
  if (dispatchAllow.length > 0) lines.push(`dispatch_allow: [${dispatchAllow.map(yamlScalar).join(', ')}]`);
  const spawnableBy = (d.spawnableBy ?? []).map((s) => s.trim()).filter(Boolean);
  if (spawnableBy.length > 0) lines.push(`spawnable_by: [${spawnableBy.map(yamlScalar).join(', ')}]`);
  return `${lines.join('\n')}\n`;
}

function yamlStringList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    if (typeof item === 'string') {
      const s = item.trim();
      if (s) out.push(s);
    } else if (item && typeof item === 'object' && 'name' in item) {
      const s = String((item as { name: unknown }).name ?? '').trim();
      if (s) out.push(s);
    }
  }
  return out;
}

export interface RoleToolGrant {
  server: string;
  /** 工具白名单；空数组=该 server 全部工具（与后端 ToolGrant.Allow 语义一致）。 */
  allow: string[];
}

export interface RoleYamlForm {
  name: string;
  routeGroup: string;
  routeDesc: string;
  keywords: string[];
  symptoms: string[];
  skills: string[];
  tools: RoleToolGrant[];
  targetScopeNone: boolean;
  approvalSubject: boolean;
  dispatchAllow: string[];
  spawnableBy: string[];
  temperature: number | null;
  maxIterations: number | null;
}

function yamlToolGrants(v: unknown): RoleToolGrant[] {
  if (!Array.isArray(v)) return [];
  const out: RoleToolGrant[] = [];
  for (const item of v) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const server = typeof obj.server === 'string' ? obj.server.trim() : '';
    if (!server) continue;
    const allow = yamlStringList(obj.allow);
    out.push({ server, allow });
  }
  return out;
}

/** 解析既有 agent.yaml 的编辑字段（未知字段由 applyRoleFormToYAML 原样保留）。 */
export function parseRoleYAMLForm(yamlText: string): RoleYamlForm | null {
  let doc: unknown;
  try {
    doc = load(yamlText);
  } catch {
    return null;
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null;
  const obj = doc as Record<string, unknown>;
  return {
    name: typeof obj.name === 'string' ? obj.name : '',
    routeGroup: typeof obj.route_group === 'string' ? obj.route_group : '',
    routeDesc: typeof obj.route_desc === 'string' ? obj.route_desc : '',
    keywords: yamlStringList(obj.route_keywords),
    symptoms: yamlStringList(obj.symptoms),
    skills: yamlStringList(obj.skills),
    tools: yamlToolGrants(obj.tools),
    targetScopeNone: obj.target_scope === 'none',
    approvalSubject: obj.approval_subject === true,
    dispatchAllow: yamlStringList(obj.dispatch_allow),
    spawnableBy: yamlStringList(obj.spawnable_by),
    temperature: typeof obj.temperature === 'number' ? obj.temperature : null,
    maxIterations: typeof obj.max_iterations === 'number' ? obj.max_iterations : null,
  };
}

export interface RoleEditInput {
  name: string;
  routeGroup: string;
  routeDesc: string;
  keywords: string[];
  symptoms?: string[];
  skills?: string[];
  tools?: RoleToolGrant[];
  targetScopeNone?: boolean;
  approvalSubject?: boolean;
  dispatchAllow?: string[];
  spawnableBy?: string[];
  temperature?: number;
  maxIterations?: number;
}

/**
 * 在既有 agent.yaml 上原位更新表单可见字段（保留 temperature / max_iterations /
 * tools / dispatch_allow / prompt_file 等未编辑字段）。注意：js-yaml 序列化不保留注释。
 */
export function applyRoleFormToYAML(originalYAML: string, input: RoleEditInput): string {
  let loaded: unknown;
  try {
    loaded = load(originalYAML);
  } catch (e) {
    throw new Error(`agent.yaml 解析失败：${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
  if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) {
    throw new Error('agent.yaml 顶层必须是对象');
  }
  const doc = { ...(loaded as Record<string, unknown>) };
  doc.name = input.name.trim();
  doc.route_group = input.routeGroup;
  doc.route_desc = input.routeDesc.trim();
  doc.route_keywords = input.keywords;
  const symptoms = (input.symptoms ?? []).map((s) => s.trim()).filter(Boolean);
  if (symptoms.length > 0) doc.symptoms = symptoms;
  else delete doc.symptoms;
  const skills = (input.skills ?? []).map((s) => s.trim()).filter(Boolean);
  if (skills.length > 0) doc.skills = skills;
  else delete doc.skills;
  if (input.tools !== undefined) {
    const tools = input.tools
      .filter((t) => t.server.trim())
      .map((t) => ({ server: t.server.trim(), allow: t.allow.map((a) => a.trim()).filter(Boolean) }));
    if (tools.length > 0) doc.tools = tools;
    else delete doc.tools;
  }
  if (input.targetScopeNone) doc.target_scope = 'none';
  else delete doc.target_scope;
  if (input.approvalSubject !== undefined) {
    if (input.approvalSubject) doc.approval_subject = true;
    else delete doc.approval_subject;
  }
  if (input.dispatchAllow !== undefined) {
    const allow = input.dispatchAllow.map((s) => s.trim()).filter(Boolean);
    if (allow.length > 0) doc.dispatch_allow = allow;
    else delete doc.dispatch_allow;
  }
  if (input.spawnableBy !== undefined) {
    const spawners = input.spawnableBy.map((s) => s.trim()).filter(Boolean);
    if (spawners.length > 0) doc.spawnable_by = spawners;
    else delete doc.spawnable_by;
  }
  if (input.temperature !== undefined && Number.isFinite(input.temperature)) {
    doc.temperature = input.temperature;
  }
  if (input.maxIterations !== undefined && Number.isFinite(input.maxIterations)) {
    doc.max_iterations = Math.round(input.maxIterations);
  }
  return dump(doc, { indent: 2, lineWidth: 120, noRefs: true });
}

/** 克隆角色：在源 agent.yaml 上应用表单字段后改 slug 为目标目录（保留未编辑字段）。 */
export function buildRoleCloneYAML(originalYAML: string, input: RoleEditInput & { dir: string }): string {
  const base = applyRoleFormToYAML(originalYAML, input);
  let loaded: unknown;
  try {
    loaded = load(base);
  } catch (e) {
    throw new Error(`克隆角色定义解析失败：${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
  if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) {
    throw new Error('克隆角色定义顶层必须是对象');
  }
  const doc = { ...(loaded as Record<string, unknown>) };
  doc.slug = `specialists/${input.dir}`;
  return dump(doc, { indent: 2, lineWidth: 120, noRefs: true });
}

/** 由预置 + 表单态组装 CreateExpertReq（pack 缺省 _shared=平台级）。 */
export function buildRoleCreateReq(input: {
  pack: string;
  dir: string;
  name: string;
  routeGroup: string;
  routeDesc: string;
  keywords: string[];
  symptoms?: string[];
  skills?: string[];
  tools?: RoleToolGrant[];
  targetScopeNone?: boolean;
  approvalSubject?: boolean;
  dispatchAllow?: string[];
  spawnableBy?: string[];
  temperature?: number;
  maxIterations?: number;
  prompt: string;
}): CreateExpertReq {
  return {
    pack: input.pack.trim() || '_shared',
    dir: input.dir.trim(),
    content: buildRoleAgentYAML({
      dir: input.dir.trim(),
      name: input.name.trim(),
      routeGroup: input.routeGroup,
      routeDesc: input.routeDesc.trim(),
      keywords: input.keywords,
      symptoms: input.symptoms,
      skills: input.skills,
      tools: input.tools,
      targetScopeNone: input.targetScopeNone,
      approvalSubject: input.approvalSubject,
      dispatchAllow: input.dispatchAllow,
      spawnableBy: input.spawnableBy,
      temperature: input.temperature,
      maxIterations: input.maxIterations,
    }),
    prompt: input.prompt.trim(),
  };
}
