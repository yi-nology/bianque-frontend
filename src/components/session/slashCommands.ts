// 斜杠命令注册表单源（批D1）：命令词、释义、类别、动作 id 与匹配逻辑的单点维护面。
// 批次254 的 SLASH_CMDS 原样迁入（11 条中文命令形状不变），扩出 kind='action' 的
// 8 条动作命令与 aliases 别名并轨（/帮助 ⇄ /help）。匹配（matchSlash/resolveExact）
// 从 Composer 内联逻辑承接：前缀命中或 label 包含，别名同样参与；带参动作
// （/policy <mode>、/rename <名>）扩「键+空格」形态的可见性与精确命中。
// 全部动作走既有封装通道（compactSession/setSessionModel/setSessionPinned/
// setSessionPolicyMode/renameSession/forkSession/createSessionShare/getCaseReport），
// 零新增端点——动作执行体在 Composer.runSlashAction（需组件上下文），这里只管注册
// 与匹配。增命令 = 加一行，无后端联动。
import type { PolicyMode } from '../../types/domain';

// 动作 id 联合（批D1）：与 SLASH_COMMANDS 里 kind='action' 的 action 字段一一对应。
export type SlashAction = 'compact' | 'model' | 'expert' | 'policy' | 'share' | 'fork' | 'rename' | 'export';

// 对话模式档位联合（批D1-M3 收紧单源）：原为 Composer 本地类型 + target?: string 弱类型，
// 现档位联合上收注册表——target 只接受 mode/policy 合法档位值（PolicyMode 单源在
// types/domain，与 internal/engine/policy 同源），写错档位在声明处即编译报错。
export type ConvMode = 'auto' | 'quick' | 'deep' | 'general' | 'explore';

export type SlashCmdDef = {
  key: string; // '/compact' 或存量中文 '/分诊'
  aliases?: string[]; // '/帮助' 与 '/help' 并轨
  label: string;
  desc: string;
  kind: 'mode' | 'policy' | 'unpin' | 'help' | 'action';
  target?: ConvMode | PolicyMode; // mode/policy 档位值（档位联合，D1-M3 收紧）
  action?: SlashAction; // action 类动作 id
  param?: string; // 带参动作的参数名（声明了才接受「键+空格+参数」的精确命中）
};

// running 灰显文案单源（批D1-M2）：此前同文案字面量在「面板灰显点击提示」与
// 「/compact 执行拦截提示」各写一份，改动易漏一处——收进注册表旁的常量单源。
export const COMPACT_RUNNING_HINT = '本轮编排进行中，等本轮结束后再压缩';

export const SLASH_COMMANDS: SlashCmdDef[] = [
  // ── 模式与策略（批次254 存量：确定性本地动作，映射既有 switchMode/switchPolicy 通道）──
  { key: '/分诊', label: '智能分诊', desc: '对话模式=自动（词表+意图分诊选流）', kind: 'mode', target: 'auto' },
  { key: '/快答', label: '快速咨询', desc: '对话模式=跳过分诊直派问答专家', kind: 'mode', target: 'quick' },
  { key: '/深诊', label: '深度诊断', desc: '对话模式=绑定链>绑定专家>故障链', kind: 'mode', target: 'deep' },
  { key: '/通用', label: '通用任务', desc: '对话模式=锁只读通用顾问', kind: 'mode', target: 'general' },
  { key: '/探索', label: '探索巡检', desc: '对话模式=多域只读体检', kind: 'mode', target: 'explore' },
  { key: '/确认', label: '执行·确认', desc: '策略=执行类方案出审批单', kind: 'policy', target: 'confirm' },
  { key: '/自动', label: '执行·自动', desc: '策略=低风险系统代批中高仍审批', kind: 'policy', target: 'auto' },
  { key: '/计划', label: '执行·计划', desc: '策略=只出方案不执行（获批可转执行）', kind: 'policy', target: 'plan' },
  { key: '/全放', label: '执行·全放', desc: '策略=仅高危需确认（L4 不豁免）', kind: 'policy', target: 'full' },
  { key: '/解钉', label: '解除钉扎', desc: '解绑专家回落自动路由（@提及可重钉）', kind: 'unpin' },
  // ── 会话动作（批D1 扩面：全部走既有封装，零新增端点）──
  { key: '/compact', label: '压缩记忆', desc: '手动压缩跨轮记忆（运行中请等本轮结束）', kind: 'action', action: 'compact' },
  { key: '/model', label: '选模型', desc: '弹模型档案选档（会话级，下一轮生效）', kind: 'action', action: 'model' },
  { key: '/expert', label: '钉专家', desc: '钉扎执行专家（等价 @ 提及通道）', kind: 'action', action: 'expert' },
  { key: '/policy', label: '切策略', desc: '带参切执行策略：/policy confirm|auto|plan|full', kind: 'action', action: 'policy', param: 'mode' },
  { key: '/share', label: '分享会话', desc: '创建只读分享链接并复制', kind: 'action', action: 'share' },
  { key: '/fork', label: '分叉会话', desc: '复制本会话上下文开新会话（消耗额度）', kind: 'action', action: 'fork' },
  { key: '/rename', label: '重命名', desc: '会话改名：/rename 新标题（无参弹输入框）', kind: 'action', action: 'rename', param: '名' },
  { key: '/export', label: '导出报告', desc: '下载终报 markdown 文件', kind: 'action', action: 'export' },
  // ── 帮助（收尾；中文主键保留，英文别名并轨）──
  { key: '/帮助', label: '命令一览', desc: '列出全部斜杠命令', kind: 'help', aliases: ['/help'] },
];

// 面板分组序（批D1）：模式与策略在上、会话动作居中（解钉归动作组）、帮助收尾。
// sortForPanel 是稳定排序——组内保持注册表原序，键盘导航序与视觉分组序一致。
const SLASH_PANEL_GROUPS: { label: string; kinds: SlashCmdDef['kind'][] }[] = [
  { label: '模式与策略', kinds: ['mode', 'policy'] },
  { label: '会话动作', kinds: ['unpin', 'action'] },
  { label: '帮助', kinds: ['help'] },
];

function slashGroupIndexOf(c: SlashCmdDef): number {
  const i = SLASH_PANEL_GROUPS.findIndex((g) => g.kinds.includes(c.kind));
  return i === -1 ? SLASH_PANEL_GROUPS.length : i;
}

export function slashGroupLabel(c: SlashCmdDef): string {
  return SLASH_PANEL_GROUPS[slashGroupIndexOf(c)]?.label ?? '';
}

export function sortForPanel(cmds: SlashCmdDef[]): SlashCmdDef[] {
  return [...cmds].sort((a, b) => slashGroupIndexOf(a) - slashGroupIndexOf(b));
}

// 命令的全部可命中键（主键 + 别名）。
function keysOf(c: SlashCmdDef): string[] {
  return [c.key, ...(c.aliases ?? [])];
}

// 前缀或 label 包含匹配（批次254 语义原样，扩两处：别名参与前缀匹配；声明了参数的
// 动作命令「键+空格+参数」形态也可见命令本身）。输入非 '/' 开头返回空。
export function matchSlash(input: string): SlashCmdDef[] {
  const q = input.trim();
  if (!q.startsWith('/')) return [];
  const words = q.slice(1);
  return SLASH_COMMANDS.filter(
    (c) =>
      keysOf(c).some((k) => k.startsWith(q)) ||
      c.label.includes(words) ||
      (!!c.param && keysOf(c).some((k) => q.startsWith(`${k} `))),
  );
}

// 精确命中：全键相等（含别名），或**声明了参数**（param）的动作命令「键+空格」形态。
// 无参动作不接受尾巴（'/compact extra' 不算命中 → 按普通文本发送，宁窄勿吞）。
export function resolveExact(input: string): SlashCmdDef | undefined {
  const q = input.trim();
  return SLASH_COMMANDS.find(
    (c) => keysOf(c).includes(q) || (!!c.param && keysOf(c).some((k) => q.startsWith(`${k} `))),
  );
}

// 抽取带参动作键后的参数段（长键优先，别名形态同样可抽；未按该命令形态输入返回空）。
export function slashArg(c: SlashCmdDef, raw: string): string {
  const q = raw.trim();
  const hit = [...keysOf(c)].sort((a, b) => b.length - a.length).find((k) => q === k || q.startsWith(`${k} `));
  return hit ? q.slice(hit.length).trim() : '';
}
