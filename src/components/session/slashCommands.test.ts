// 斜杠命令注册表单源（批D1）单测：
// ① 存量 11 条中文命令逐条对齐批次254 现场底账（key/label/desc/kind/target）；
// ② 新增 8 条动作命令（kind=action + action 动作 id 对位）；
// ③ /帮助 与 /help 别名并轨（aliases 生效，解析命中同一命令）；
// ④ matchSlash 前缀 + label 包含匹配语义不变（扩带参形态可见性）；
// ⑤ resolveExact 精确命中含别名；slashArg 抽取带参动作参数；
// ⑥ 面板分组序（mode/policy 在上、action 居中、help 收尾）= 键盘导航序。
import { describe, expect, it } from 'vitest';
import {
  SLASH_COMMANDS,
  matchSlash,
  resolveExact,
  slashArg,
  slashGroupLabel,
  sortForPanel,
  type SlashCmdDef,
} from './slashCommands';

// 批次254 现场底账（迁移自 Composer.tsx SLASH_CMDS，增命令不改此处存量形状）。
const LEGACY: { key: string; label: string; desc: string; kind: SlashCmdDef['kind']; target?: string }[] = [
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
  { key: '/帮助', label: '命令一览', desc: '列出全部斜杠命令', kind: 'help' },
];

describe('斜杠注册表·存量 11 条（批次254 底账逐条对齐）', () => {
  it('key/label/desc/kind/target 逐条一致，且总数=11 存量 + 8 动作', () => {
    for (const want of LEGACY) {
      const got = SLASH_COMMANDS.find((c) => c.key === want.key);
      expect(got, `缺命令 ${want.key}`).toBeTruthy();
      expect(got!.label).toBe(want.label);
      expect(got!.desc).toBe(want.desc);
      expect(got!.kind).toBe(want.kind);
      expect(got!.target).toBe(want.target);
    }
    expect(SLASH_COMMANDS).toHaveLength(LEGACY.length + 8);
  });

  it('存量 10 条不设 aliases/action（/帮助 例外：只加 /help 别名）', () => {
    for (const c of SLASH_COMMANDS.filter((x) => x.key !== '/帮助' && LEGACY.some((l) => l.key === x.key))) {
      expect(c.aliases, `${c.key} 不应有别名`).toBeUndefined();
      expect(c.action, `${c.key} 不应有动作 id`).toBeUndefined();
    }
    expect(SLASH_COMMANDS.find((c) => c.key === '/帮助')!.aliases).toEqual(['/help']);
  });
});

describe('斜杠注册表·8 条动作命令（批D1 扩面）', () => {
  const ACTIONS: [string, string][] = [
    ['/compact', 'compact'],
    ['/model', 'model'],
    ['/expert', 'expert'],
    ['/policy', 'policy'],
    ['/share', 'share'],
    ['/fork', 'fork'],
    ['/rename', 'rename'],
    ['/export', 'export'],
  ];

  it('8 条齐且 kind=action、action id 对位、均有释义', () => {
    for (const [key, action] of ACTIONS) {
      const c = SLASH_COMMANDS.find((x) => x.key === key);
      expect(c, `缺动作命令 ${key}`).toBeTruthy();
      expect(c!.kind).toBe('action');
      expect(c!.action).toBe(action);
      expect(c!.label).not.toBe('');
      expect(c!.desc).not.toBe('');
    }
  });

  it('动作 id 联合恰好收口 8 个值（无漂移）', () => {
    const ids = SLASH_COMMANDS.filter((c) => c.kind === 'action').map((c) => c.action).sort();
    expect(ids).toEqual(['compact', 'expert', 'export', 'fork', 'model', 'policy', 'rename', 'share']);
  });
});

describe('别名并轨（/帮助 ⇄ /help）', () => {
  it('resolveExact 别名命中与主键命中是同一条命令', () => {
    const zh = resolveExact('/帮助');
    expect(zh?.kind).toBe('help');
    expect(zh?.aliases).toContain('/help');
    expect(resolveExact('/help')).toBe(zh);
  });

  it('matchSlash 以别名前缀也能捞出该命令', () => {
    expect(matchSlash('/help').map((c) => c.key)).toContain('/帮助');
  });
});

describe('matchSlash 匹配语义（前缀 + label 包含，批次254 原样保持）', () => {
  it('前缀匹配：/快 只中 /快答', () => {
    expect(matchSlash('/快').map((c) => c.key)).toEqual(['/快答']);
  });

  it('label 包含匹配：/智能 命中 /分诊（label=智能分诊）', () => {
    expect(matchSlash('/智能').map((c) => c.key)).toContain('/分诊');
  });

  it('非斜杠输入与空前缀不匹配任何命令', () => {
    expect(matchSlash('磁盘满了怎么办')).toEqual([]);
    expect(matchSlash('')).toEqual([]);
  });

  it('带参形态仍可见命令：/policy plan 能捞出 /policy', () => {
    expect(matchSlash('/policy plan').map((c) => c.key)).toContain('/policy');
    expect(matchSlash('/rename 新标题').map((c) => c.key)).toContain('/rename');
  });
});

describe('resolveExact 精确命中（含别名与带参形态）', () => {
  it('全键命中、部分键不中、带参动作命中', () => {
    expect(resolveExact('/深诊')?.kind).toBe('mode');
    expect(resolveExact('/深')).toBeUndefined();
    expect(resolveExact('/policyx')).toBeUndefined();
    expect(resolveExact('/policy plan')?.action).toBe('policy');
  });

  it('无参动作不接受尾巴参数：/compact extra 不算精确命中', () => {
    expect(resolveExact('/compact extra')).toBeUndefined();
    expect(resolveExact('/compact')).toBeTruthy();
  });
});

describe('slashArg 带参抽取', () => {
  it('主键与空参两态', () => {
    const p = resolveExact('/policy plan')! as SlashCmdDef;
    expect(slashArg(p, '/policy plan')).toBe('plan');
    expect(slashArg(p, '/policy')).toBe('');
  });

  it('/rename 带中文名可整段抽出', () => {
    const r = resolveExact('/rename 数据库超时排查')! as SlashCmdDef;
    expect(r.action).toBe('rename');
    expect(slashArg(r, '/rename 数据库超时排查')).toBe('数据库超时排查');
  });
});

describe('面板分组（键盘导航序 = 视觉分组序）', () => {
  it('mode/policy 组在上、action 居中（unpin 同组）、help 收尾', () => {
    const ordered = sortForPanel(SLASH_COMMANDS).map((c) => c.kind);
    const lastTuner = Math.max(ordered.lastIndexOf('mode'), ordered.lastIndexOf('policy'));
    const firstAction = ordered.indexOf('action');
    const firstHelp = ordered.indexOf('help');
    expect(lastTuner).toBeLessThan(firstAction);
    expect(firstAction).toBeLessThan(firstHelp);
    expect(ordered[ordered.length - 1]).toBe('help');
  });

  it('分组标签单源：mode/policy=模式与策略、unpin/action=会话动作、help=帮助', () => {
    const byKey = (k: string) => SLASH_COMMANDS.find((c) => c.key === k)!;
    expect(slashGroupLabel(byKey('/分诊'))).toBe('模式与策略');
    expect(slashGroupLabel(byKey('/确认'))).toBe('模式与策略');
    expect(slashGroupLabel(byKey('/解钉'))).toBe('会话动作');
    expect(slashGroupLabel(byKey('/compact'))).toBe('会话动作');
    expect(slashGroupLabel(byKey('/帮助'))).toBe('帮助');
  });
});
