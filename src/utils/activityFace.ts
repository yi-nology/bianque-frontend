// 活动面人话化（LoopForge chatbot/src/activity.js 对标移植）：工具调用不再只以
// 「原始工具名 + args JSON」示人，而是还原成动作短语（正在搜索 / 已读取 / 已运行 …），
// 能解析出参数时带一行目标摘要（文件名、命令首行、查询词、主机等）；相邻调用聚组时
// 合成一行摘要（「已搜索代码、读取文件」），流式中的调用/聚组用进行时。
// 纯函数、无 React 依赖——ObservationFeed / RoundFeed 与单测共用同一张表，避免文案漂移。
export type ActivityKind =
  | 'command'
  | 'program'
  | 'read'
  | 'edit'
  | 'search'
  | 'web'
  | 'role'
  | 'plan'
  | 'workflow'
  | 'verify'
  | 'image'
  | 'skill'
  | 'tool';

export interface ActivityFace {
  kind: ActivityKind;
  busy: string;
  done: string;
}

// bareToolName：剥离 MCP 命名空间（mcp__server__tool → tool；agentflow__x → x）。
// dot 前缀（ask-ops.run_readonly_command）留给 face 匹配的双轨：tail 用于锚定匹配，
// 全名用于包含匹配，避免 server 段关键词误伤。
export function bareToolName(tool?: string): string {
  let name = (tool || '').trim();
  if (!name) return '';
  if (name.toLowerCase().startsWith('mcp__')) {
    const idx = name.lastIndexOf('__');
    if (idx > 0) name = name.slice(idx + 2);
  }
  return name.replace(/^(?:agentflow_session|agentflow)__/, '');
}

const GROUP_NOUNS: Record<string, string> = {
  运行: '运行命令',
  读取: '读取文件',
  编辑: '编辑文件',
  搜索: '搜索代码',
  浏览: '浏览网页',
  查看: '查看文件',
  查询: '查询数据',
};

// activityFace：工具身份 → { kind, busy, done }。顺序即优先级（具体工具/动作词先于
// 宽泛正则），与 LoopForge activityFace 的判定顺序保持一致并补扁鹊自有工具族。
export function activityFace(tool?: string): ActivityFace {
  const raw = bareToolName(tool);
  const name = raw.toLowerCase();
  const dot = name.lastIndexOf('.');
  const tail = dot >= 0 ? name.slice(dot + 1) : name;

  if (tail === 'verification' || tail === 'verify') {
    return { kind: 'verify', busy: '正在验证', done: '已验证' };
  }
  if (/submit_gate_result/.test(tail)) {
    return { kind: 'verify', busy: '正在提交节点结果', done: '已提交节点结果' };
  }
  if (/workbench_workspace_open/.test(tail)) {
    return { kind: 'workflow', busy: '正在打开工作区', done: '已打开工作区' };
  }
  if (tail === 'workspace_docker_build') {
    return { kind: 'workflow', busy: '正在构建 Docker 镜像', done: '已构建 Docker 镜像' };
  }
  if (/workbench_delivery_register/.test(tail)) {
    return { kind: 'workflow', busy: '正在登记交付', done: '已登记交付' };
  }
  if (/workbench_publish_artifact/.test(tail)) {
    return { kind: 'tool', busy: '正在发布产物', done: '已发布产物' };
  }
  if (/todo/.test(tail)) {
    return { kind: 'plan', busy: '正在更新计划', done: '已更新计划' };
  }
  if (/^(task|agent|dispatch_.*|spawn_.*)$/.test(tail)) {
    return { kind: 'role', busy: '正在委派子任务', done: '已委派子任务' };
  }
  if (tail === 'ask_user' || tail === 'ask_question') {
    return { kind: 'role', busy: '正在等待你的回答', done: '已收到你的回答' };
  }
  if (/script_validate|validate_script/.test(tail)) {
    return { kind: 'verify', busy: '正在校验脚本', done: '已校验脚本' };
  }
  if (/toolsearch|search_tools|tools_search/.test(tail)) {
    return { kind: 'search', busy: '正在查找工具', done: '已查找工具' };
  }
  if (/tool_schema|lookup_tool_param_schema/.test(tail)) {
    return { kind: 'search', busy: '正在查看工具说明', done: '已查看工具说明' };
  }
  if (tail === 'use_skill' || tail === 'load_skill') {
    return { kind: 'skill', busy: '正在加载技能', done: '已加载技能' };
  }
  if (tail === 'run_program' || tail === 'sandbox_exec') {
    return { kind: 'program', busy: '正在运行程序', done: '已运行程序' };
  }
  if (/^cron_(create|update|delete)$/.test(tail)) {
    return { kind: 'workflow', busy: '正在更新定时任务', done: '已更新定时任务' };
  }
  if (/^cron_(list|get|runs)$/.test(tail)) {
    return { kind: 'read', busy: '正在查看定时任务', done: '已查看定时任务' };
  }
  // 平台面 CRUD（LoopForge 同名映射）：workflows→LOOP / agents→角色 / issues→需求 …
  const platform = tail.match(
    /^(workflows|agents|issues|runs|repositories|rules|skills)_(list|get|save|clone|publish)$/,
  );
  if (platform) {
    const [, type, action] = platform;
    const noun = {
      workflows: 'LOOP',
      agents: '角色',
      issues: '需求',
      runs: '运行',
      repositories: '仓库',
      rules: '规则',
      skills: '技能',
    }[type as 'workflows' | 'agents' | 'issues' | 'runs' | 'repositories' | 'rules' | 'skills'];
    const verb = {
      list: ['查看', `${noun}${type === 'workflows' ? ' ' : ''}列表`],
      get: ['读取', noun],
      save: ['保存', noun],
      clone: ['复制', noun],
      publish: ['发布', noun],
    }[action as 'list' | 'get' | 'save' | 'clone' | 'publish'];
    return {
      kind:
        type === 'workflows'
          ? 'workflow'
          : type === 'agents'
            ? 'role'
            : action === 'get'
              ? 'read'
              : action === 'list'
                ? 'search'
                : 'tool',
      busy: `正在${verb[0]}${type === 'workflows' ? ' ' : ''}${verb[1]}`,
      done: `已${verb[0]}${type === 'workflows' ? ' ' : ''}${verb[1]}`,
    };
  }
  if (/bash|shell|command|terminal|^exec|ssh_execute/.test(tail)) {
    return { kind: 'command', busy: '正在运行', done: '已运行' };
  }
  if (/imagegen|generate.?image|生图|画图/.test(tail)) {
    return { kind: 'image', busy: '正在生成图片', done: '已生成图片' };
  }
  if (/^http_api$|^http_|^fetch_/.test(tail)) {
    return { kind: 'web', busy: '正在请求接口', done: '已请求接口' };
  }
  if (/kb_fetch|read_document/.test(tail)) {
    return { kind: 'read', busy: '正在读取', done: '已读取' };
  }
  if (/search_knowledge|kb_search/.test(tail)) {
    return { kind: 'search', busy: '正在搜索', done: '已搜索' };
  }
  if (/knowledge/.test(tail)) {
    return { kind: 'read', busy: '正在读取', done: '已读取' };
  }
  if (/browser|fetch|web.?search|navigate/.test(tail)) {
    return { kind: 'web', busy: '正在浏览', done: '已浏览' };
  }
  if (/query|metrics/.test(tail)) {
    return { kind: 'search', busy: '正在查询', done: '已查询' };
  }
  if (/write|edit|patch/.test(tail)) {
    return { kind: 'edit', busy: '正在编辑', done: '已编辑' };
  }
  if (/read|attachment/.test(tail)) {
    return { kind: 'read', busy: '正在读取', done: '已读取' };
  }
  if (/search|grep|glob|find/.test(tail)) {
    return { kind: 'search', busy: '正在搜索', done: '已搜索' };
  }
  if (/workflow|sop/.test(tail)) {
    return { kind: 'workflow', busy: '正在处理 LOOP', done: '已处理 LOOP' };
  }
  if (/list|tree/.test(tail)) {
    return { kind: 'search', busy: '正在查看', done: '已查看' };
  }
  return { kind: 'tool', busy: '正在调用工具', done: '已调用工具' };
}

// 参数摘要可读字段（按语义优先级）：路径/文档 ID/命令/查询/模式/标题/主机/工具名。
const TARGET_KEYS = [
  'file_path',
  'filePath',
  'file',
  'filename',
  'knowledge_id',
  'document_id',
  'command',
  'cmd',
  'query',
  'pattern',
  'path',
  'body',
  'target',
  'question',
  'aspects',
  'script',
  'args',
  'url',
  'host',
  'hosts',
  'cluster',
  'namespace',
  'pod',
  'title',
  'name',
  'skill',
  'slug',
  'tool',
  'tool_name',
  'sandbox_profile_id',
  'sandboxProfileId',
] as const;

function pickTarget(args: Record<string, unknown>): string {
  const commands = args.commands;
  if (Array.isArray(commands)) {
    const list = commands.filter((c): c is string => typeof c === 'string' && c.trim() !== '');
    if (list.length === 1) return list[0];
    if (list.length > 1) return `${list.length} 条命令`;
  }
  // sandbox_exec 的 argv（["bash","-lc","…"]）：拼成一行命令展示而非只给首段
  if (Array.isArray(args.args)) {
    const argv = args.args.filter((a): a is string => typeof a === 'string' && a.trim() !== '');
    if (argv.length === 1) return argv[0];
    if (argv.length > 1) return argv.join(' ');
  }
  for (const key of TARGET_KEYS) {
    const value = args[key];
    if (value === undefined || value === null) continue;
    if (typeof value === 'string' && value.trim() !== '') return value;
    if (Array.isArray(value)) {
      const first = value.find((v): v is string => typeof v === 'string' && v.trim() !== '');
      if (first) return first;
      continue;
    }
    if (key === 'path' || key === 'body') {
      const nested = pickTarget(value as Record<string, unknown>);
      if (nested) return nested;
    }
  }
  return '';
}

// activityTarget：一行目标摘要。JSON 参数按字段优先级抽取；非 JSON 仅命令类保留原文
// （其余返回空串，避免把半截 JSON 当目标显示）。读/写类路径取末段文件名，命令取首行。
export function activityTarget(tool: string | undefined, args?: string): string {
  if (!args) return '';
  const face = activityFace(tool);
  const raw = bareToolName(tool);
  const name = raw.toLowerCase();
  const dot = name.lastIndexOf('.');
  const tail = dot >= 0 ? name.slice(dot + 1) : name;
  if (/toolsearch|search_tools|tools_search|tool_schema|lookup_tool_param_schema/.test(tail)) {
    return '';
  }
  let detail = args.trim();
  if (!detail) return '';
  if (/^[{[]/.test(detail)) {
    try {
      const value = JSON.parse(detail) as unknown;
      const obj: Record<string, unknown> =
        value && typeof value === 'object' && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : {};
      const nestedArg =
        obj.arguments && typeof obj.arguments === 'object' && !Array.isArray(obj.arguments)
          ? (obj.arguments as Record<string, unknown>)
          : null;
      // arguments 可能是嵌套 JSON 串（MCP 包装形态）
      let argsObj = obj;
      if (nestedArg) argsObj = nestedArg;
      else if (typeof obj.arguments === 'string') {
        try {
          const inner = JSON.parse(obj.arguments) as unknown;
          if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
            argsObj = inner as Record<string, unknown>;
          }
        } catch {
          // 保持原对象
        }
      }
      detail = pickTarget(argsObj);
    } catch {
      if (face.kind !== 'command' && face.kind !== 'program') return '';
    }
  } else if (face.kind !== 'command' && face.kind !== 'program') {
    return '';
  }
  if (typeof detail !== 'string') return '';
  detail = detail.split('\n')[0].trim();
  if (!detail) return '';
  // 运行时已带展示标签/命名空间残留（mcp__/agentflow__）不往目标位移搬运。
  if (tail !== 'workspace_docker_build' && /mcp__|agentflow__/.test(detail)) return '';
  if ((face.kind === 'read' || face.kind === 'edit') && !/\s/.test(detail)) {
    const parts = detail.split(/[\\/]/).filter(Boolean);
    return parts.length > 0 ? parts[parts.length - 1] : detail;
  }
  return detail.length > 120 ? `${detail.slice(0, 119)}…` : detail;
}

function latencyText(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

// activityLabel：行首动作短语。pending ⇒ 进行时；命令类耗时 ≥1s 时补「已在 Xs 内运行」
// （LoopForge Step 同款，让长命令自己说明耗在哪）。
export function activityLabel(
  tool: string | undefined,
  opts: { pending?: boolean; latencyMs?: number } = {},
): string {
  const face = activityFace(tool);
  if (opts.pending) return face.busy;
  if (
    face.kind === 'command' &&
    opts.latencyMs !== undefined &&
    Number.isFinite(opts.latencyMs) &&
    opts.latencyMs >= 1000
  ) {
    return `已在${latencyText(opts.latencyMs)}内运行`;
  }
  return face.done;
}

// activityGroupSummary：一轮相邻调用的折叠摘要——按动作去重有序拼装，最多 3 项。
// 例：「已运行命令、读取文件」「已搜索、已读取」→ 已搜索代码词表归并见 GROUP_NOUNS。
export function activityGroupSummary(
  tools: (string | undefined)[],
  opts: { active?: boolean } = {},
): string {
  const parts: string[] = [];
  for (const tool of tools) {
    const label = activityFace(tool).done.replace(/^已/, '');
    const part = GROUP_NOUNS[label] || label;
    if (!parts.includes(part)) parts.push(part);
  }
  if (parts.length === 0) return opts.active ? '正在思考' : '已思考';
  const text = parts.length > 3 ? `${parts.slice(0, 3).join('、')}等` : parts.join('、');
  return opts.active ? `正在${text}` : `已${text}`;
}

// activityGroupKind：组内出现最多的 kind（图标选择用）；空组回退 tool。
export function activityGroupKind(tools: (string | undefined)[]): ActivityKind {
  const counts = new Map<ActivityKind, number>();
  for (const tool of tools) {
    const kind = activityFace(tool).kind;
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  let best: ActivityKind = 'tool';
  let bestCount = 0;
  for (const [kind, count] of counts) {
    if (count > bestCount) {
      best = kind;
      bestCount = count;
    }
  }
  return best;
}
