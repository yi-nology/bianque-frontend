// @ 资源引用（批D2）单测：
// ① injectAtToken 剥尾部 @query 插入 [@type:name] 纯文本标记（发送面零转换）；
// ② AT_TOKEN_RE 从含标记文本反解出 type/name（供回显 chip；标记不可嵌套/不可含空格）；
// ③ buildAtGroups 按 query 过滤且每组封顶 8（沿用现名册 ≤8 纪律），组序稳定；
// ④ 数据源惰性加载 + 模块级缓存（重复 ensure 只打一次端点）；
// ⑤ 失败静默降级：非专家源全挂 ⇒ 仅剩专家候选（不炸输入台）；
// ⑥ 专家候选沿用批次255 底账过滤（enabled + 可用面 effective_enabled，批 680）。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAssetScopeStore } from '../../store/assetScopeStore';

vi.mock('../../api/hosts', () => ({ suggestHosts: vi.fn() }));
vi.mock('../../api/chains', () => ({ listChains: vi.fn() }));
vi.mock('../../api/knowledge', () => ({ listKnowledgeDocs: vi.fn() }));
vi.mock('../../api/automations', () => ({ listAutomations: vi.fn() }));
vi.mock('../../api/experts', () => ({ listExperts: vi.fn() }));
vi.mock('../../api/inventory', () => ({ listSkills: vi.fn() }));
vi.mock('../../api/requirements', () => ({ listRequirements: vi.fn() }));
vi.mock('../../api/sessions', () => ({ listSessions: vi.fn() }));

import { suggestHosts } from '../../api/hosts';
import { listChains } from '../../api/chains';
import { listKnowledgeDocs } from '../../api/knowledge';
import { listAutomations } from '../../api/automations';
import { listExperts } from '../../api/experts';
import { listSkills } from '../../api/inventory';
import { listRequirements } from '../../api/requirements';
import { listSessions } from '../../api/sessions';
import {
  AT_TOKEN_RE,
  buildAtGroups,
  ensureAtResources,
  injectAtToken,
  resetAtResourcesForTest,
  type AtRef,
} from './atResources';

const mockSuggestHosts = vi.mocked(suggestHosts);
const mockListChains = vi.mocked(listChains);
const mockListKnowledge = vi.mocked(listKnowledgeDocs);
const mockListAutomations = vi.mocked(listAutomations);
const mockListExperts = vi.mocked(listExperts);
const mockListSkills = vi.mocked(listSkills);
const mockListRequirements = vi.mocked(listRequirements);
const mockListSessions = vi.mocked(listSessions);

// 标准种子数据：五源各 ≥2 条、专家含停用与可用面关停样例（过滤判据见分组用例）。
function seedHappyPath(): void {
  mockSuggestHosts.mockResolvedValue({
    hosts: [
      { host: 'node-1', source: 'session', last_used: 1700000000 },
      { host: 'node-2', source: 'credential', last_used: 0 },
      { host: '10.0.0.8', source: 'memory', last_used: 0 },
      { host: 'bad host', source: 'session', last_used: 0 }, // 含空格：不可成标记，候选面必须剔除
    ],
    clusters: ['prod-cluster', 'staging'],
  });
  mockListChains.mockResolvedValue({
    chains: [
      {
        id: 'c1', slug: 'disk-full', name: '磁盘满排查', description: '容量巡检与清理建议',
        spec_yaml: '', enabled: true, node_count: 3, created_by: '', created_at: '', updated_at: '', team_id: '',
      },
      {
        id: 'c2', slug: 'net-latency', name: '网络时延排查', description: '',
        spec_yaml: '', enabled: false, node_count: 2, created_by: '', created_at: '', updated_at: '', team_id: '',
      },
    ],
  });
  mockListKnowledge.mockResolvedValue({
    total: 2,
    docs: [
      {
        name: 'runbook-disk.md', path: 'runbook-disk.md', source: 'manual',
        title: '磁盘处置手册', group: '', size_bytes: 0, updated_at: 0, team_slug: '', pack: '',
      },
      {
        name: 'cases/0908-abcd.md', path: 'cases/0908-abcd.md', source: 'cases',
        title: '0908 磁盘告警复盘', group: '', size_bytes: 0, updated_at: 0, team_slug: '', pack: '',
      },
    ],
  });
  mockListAutomations.mockResolvedValue({
    automations: [
      {
        id: 'auto-1', title: '每夜全量巡检', enabled: true, trigger_type: 'cron', cron_expr: '0 2 * * *',
        run_at: '', entry: '', input: '', host: 'node-1', overlap: '', max_runs: 0, run_count: 0, status: 'active',
        next_run_at: '', last_run_at: '', last_session_id: '', created_by: '', created_at: '', updated_at: '',
        expert_slug: '', policy_mode: '', cluster: '', team_id: '', last_error: '', failure_threshold: 0,
        auto_pause_on_failure: false, consecutive_failures: 0, recent_runs: [],
      },
    ],
  });
  // atResources 只消费 ExpertView 的 slug/name/pack/enabled 四字段——种子按需给最小面
  mockListExperts.mockResolvedValue({
    experts: [
      { slug: 'specialists/io-analysis', name: 'IO 分析师', pack: 'specialists', enabled: true },
      { slug: 'specialists/net', name: '网络分析师', pack: 'specialists', enabled: true },
      { slug: 'generalist/qa', name: '通用顾问', pack: '_shared', enabled: false }, // 停用：不进候选
    ] as never,
    groups: [],
    all_skills: [],
  });
  mockListSkills.mockResolvedValue({
    skills: [
      { name: 'disk-triage', description: '磁盘满排查技能', mode: 'on_demand', source: '_shared', used_by: [], version: '1.0.0', maturity: 'stable', requires_mcp: [], deprecated: {}, provides: [] },
      { name: 'nginx-reload', description: 'nginx 热重载', mode: 'static', source: '_shared', used_by: [], version: '1.0.0', maturity: 'stable', requires_mcp: [], deprecated: {}, provides: [] },
    ] as never,
  });
  // 需求/运行（LoopForge @ 搜索对齐）：atResources 只消费 id/title/status/priority 与
  // session_id/title/case_id/status/host 最小面。
  mockListRequirements.mockResolvedValue({
    items: [
      { requirement_id: 7, title: '支付网关升级', status: 'in_progress', priority: 'high' },
      { requirement_id: 8, title: '磁盘告警治理', status: 'open', priority: 'medium' },
    ] as never,
    next_cursor: '',
  });
  mockListSessions.mockResolvedValue({
    items: [
      { session_id: 'sess-1225-abcd', case_id: 'C-abcd', title: '磁盘满排查', status: 'succeeded', host: 'node-1' },
      { session_id: 'sess-1225-efgh', case_id: 'C-efgh', title: '网络时延排查', status: 'running', host: 'node-2' },
    ] as never,
    next_cursor: '',
  });
}

beforeEach(() => {
  resetAtResourcesForTest();
  vi.clearAllMocks();
  useAssetScopeStore.setState({ surface: null });
  seedHappyPath();
});

describe('buildAtGroups 技能组（M2b）', () => {
  it('技能组出现在组序中且可查询过滤', async () => {
    await ensureAtResources();
    const groups = buildAtGroups('');
    const skillGroup = groups.find((g) => g.type === 'skill');
    expect(skillGroup?.label).toBe('技能');
    expect(skillGroup?.items.length).toBe(2);
    const filtered = buildAtGroups('disk').find((g) => g.type === 'skill');
    expect(filtered?.items.map((i) => i.name)).toEqual(['disk-triage']);
  });
});

describe('injectAtToken 剥 @query 插标记', () => {
  const hostRef: AtRef = { type: 'host', name: 'node-1', label: 'node-1' };

  it('brief 原样断言：排查 @ → 排查 [@host:node-1]', () => {
    expect(injectAtToken('排查 @', hostRef)).toBe('排查 [@host:node-1]');
  });

  it('@query 整段剥净：排查 @node → 排查 [@host:node-1]', () => {
    expect(injectAtToken('排查 @node', hostRef)).toBe('排查 [@host:node-1]');
    // 非弹层态（@ 不在尾部）不注入——与 Composer 弹层打开态同口径，宁窄勿吞
    expect(injectAtToken('排查 @node-1 前缀保留', hostRef)).toBe('排查 @node-1 前缀保留');
  });

  it('词首 @（句首）：@ → [@host:node-1]', () => {
    expect(injectAtToken('@', hostRef)).toBe('[@host:node-1]');
    expect(injectAtToken('@nod', hostRef)).toBe('[@host:node-1]');
  });

  it('五类资源均可注入：chain/knowledge/automation/cluster 形态对位', () => {
    expect(injectAtToken('跑 @disk', { type: 'chain', name: 'disk-full', label: '磁盘满排查' })).toBe('跑 [@chain:disk-full]');
    expect(injectAtToken('查 @runbook', { type: 'knowledge', name: 'runbook-disk.md', label: '磁盘处置手册' })).toBe('查 [@knowledge:runbook-disk.md]');
    expect(injectAtToken('巡 @每夜', { type: 'automation', name: 'auto-1', label: '每夜全量巡检' })).toBe('巡 [@automation:auto-1]');
    expect(injectAtToken('看 @prod', { type: 'cluster', name: 'prod-cluster', label: 'prod-cluster' })).toBe('看 [@cluster:prod-cluster]');
    // M2b：技能标记（与后端 mention 词表 skill 对齐——Library.Get 全文注入）
    expect(injectAtToken('用 @disk', { type: 'skill', name: 'disk-triage', label: 'disk-triage' })).toBe('用 [@skill:disk-triage]');
    // LoopForge @ 需求/运行对齐（后端 requirement/run 注入摘要）
    expect(injectAtToken('看 @支付', { type: 'requirement', name: '7', label: '支付网关升级' })).toBe('看 [@requirement:7]');
    expect(injectAtToken('参 @磁盘', { type: 'run', name: 'sess-1225-abcd', label: '磁盘满排查' })).toBe('参 [@run:sess-1225-abcd]');
  });

  it('边界：不安全名（空格/括号/@）不注入，原文返回（宁窄勿吞）', () => {
    expect(injectAtToken('排查 @', { type: 'host', name: 'bad host', label: 'x' })).toBe('排查 @');
    expect(injectAtToken('排查 @', { type: 'host', name: 'a[b]', label: 'x' })).toBe('排查 @');
    expect(injectAtToken('排查 @', { type: 'host', name: 'a@b', label: 'x' })).toBe('排查 @');
  });
});

describe('AT_TOKEN_RE 反解（回显 chip 用）', () => {
  it('从含标记文本反解出 type/name', () => {
    const m = AT_TOKEN_RE.exec('排查 [@host:node-1] 的磁盘');
    expect(m).toBeTruthy();
    expect(m![1]).toBe('host');
    expect(m![2]).toBe('node-1');
    AT_TOKEN_RE.lastIndex = 0;
  });

  it('全文多标记逐个反解（matchAll 不串位）', () => {
    const hits = [...'[@chain:disk-full] 与 [@knowledge:runbook-disk.md]'.matchAll(AT_TOKEN_RE)];
    expect(hits).toHaveLength(2);
    expect(hits[0][1]).toBe('chain');
    expect(hits[0][2]).toBe('disk-full');
    expect(hits[1][1]).toBe('knowledge');
    expect(hits[1][2]).toBe('runbook-disk.md');
  });

  it('边界：标记不可嵌套——名含 [ 不解析（部分残缺也不强解）', () => {
    expect([...('[[@host:a[b]]'.matchAll(AT_TOKEN_RE))]).toHaveLength(0);
    expect([...('[@host:a[b]]'.matchAll(AT_TOKEN_RE))]).toHaveLength(0);
  });

  it('边界：标记不可含空格——名含空格不解析', () => {
    expect([...('[@host:node 1]'.matchAll(AT_TOKEN_RE))]).toHaveLength(0);
  });

  it('边界：裸 @host:xxx（无括号）与跨类型未知前缀不解析', () => {
    expect([...('看 @host:node-1 帮忙'.matchAll(AT_TOKEN_RE))]).toHaveLength(0);
  });
});

describe('buildAtGroups 分组/过滤/封顶', () => {
  it('惰性加载后九组齐出，组序稳定（专家在上，其余按 主机/集群/故障链/知识/技能/自动化/需求/运行）', async () => {
    await ensureAtResources();
    const groups = buildAtGroups('');
    expect(groups.map((g) => g.type)).toEqual(['expert', 'host', 'cluster', 'chain', 'knowledge', 'skill', 'automation', 'requirement', 'run']);
  });

  it('需求/运行候选（LoopForge @ 搜索对齐）：标签/hint 与 query 过滤', async () => {
    await ensureAtResources();
    const reqGroup = buildAtGroups('').find((g) => g.type === 'requirement');
    expect(reqGroup?.label).toBe('需求');
    expect(reqGroup?.items[0]).toMatchObject({ type: 'requirement', name: '7', label: '支付网关升级' });
    expect(reqGroup?.items[0].hint).toContain('#7');
    const runGroup = buildAtGroups('').find((g) => g.type === 'run');
    expect(runGroup?.label).toBe('运行');
    expect(runGroup?.items[0]).toMatchObject({ type: 'run', name: 'sess-1225-abcd', label: '磁盘满排查' });
    expect(runGroup?.items[0].hint).toContain('succeeded');
    const hit = buildAtGroups('支付').find((g) => g.type === 'requirement');
    expect(hit?.items.map((i) => i.name)).toEqual(['7']);
  });

  it('query 过滤：node 只留命中项（name 或 label 包含）', async () => {
    await ensureAtResources();
    const groups = buildAtGroups('node');
    const flat = groups.flatMap((g) => g.items.map((i) => `${i.type}:${i.name}`));
    expect(flat).toContain('host:node-1');
    expect(flat).toContain('host:node-2');
    expect(flat).not.toContain('host:10.0.0.8');
    // label 命中同样算：磁盘 只留 disk-full 链与磁盘手册
    const disk = buildAtGroups('磁盘').flatMap((g) => g.items.map((i) => `${i.type}:${i.name}`));
    expect(disk).toContain('chain:disk-full');
    expect(disk).toContain('knowledge:runbook-disk.md');
    expect(disk).not.toContain('chain:net-latency');
  });

  it('每组封顶 8（10 台主机只出 8，沿用现名册 ≤8 纪律）', async () => {
    resetAtResourcesForTest();
    const many = Array.from({ length: 10 }, (_, i) => ({ host: `h-${i}`, source: 'session', last_used: 0 }));
    mockSuggestHosts.mockResolvedValue({ hosts: many, clusters: [] });
    await ensureAtResources();
    const hostGroup = buildAtGroups('').find((g) => g.type === 'host');
    expect(hostGroup?.items).toHaveLength(8);
  });

  it('不安全名不进候选（含空格主机剔出面板——标记不可含空格的前置闸）', async () => {
    await ensureAtResources();
    const names = buildAtGroups('').flatMap((g) => g.items.map((i) => i.name));
    expect(names).not.toContain('bad host');
  });

  it('停链不进候选（enabled=false 剔除）', async () => {
    await ensureAtResources();
    const chainNames = buildAtGroups('').find((g) => g.type === 'chain')?.items.map((i) => i.name) ?? [];
    expect(chainNames).toContain('disk-full');
    expect(chainNames).not.toContain('net-latency');
  });

  it('专家候选沿用批次255 底账：enabled + 可用面 effective_enabled（批 680）', async () => {
    await ensureAtResources();
    // 可用面未加载（surface=null）不拦：停用项仍被 enabled 滤掉
    let slugs = buildAtGroups('').find((g) => g.type === 'expert')?.items.map((i) => i.name) ?? [];
    expect(slugs).toEqual(['specialists/io-analysis', 'specialists/net']);
    // 可用面加载后：io-analysis 被本人关闭 ⇒ 只剩 net
    useAssetScopeStore.setState({
      surface: {
        username: 'tester',
        packs: [], mcps: [], skills: [],
        experts: [{
          kind: 'expert', key: 'specialists/io-analysis', label: 'IO 分析师', pack: 'specialists',
          global_enabled: true, admin_denied: false, self_disabled: true, locked: false, effective_enabled: false,
        }],
      },
    });
    slugs = buildAtGroups('').find((g) => g.type === 'expert')?.items.map((i) => i.name) ?? [];
    expect(slugs).toEqual(['specialists/net']);
  });
});

describe('数据源纪律：缓存 + 失败静默降级', () => {
  it('重复 ensure 只打一次端点（首 @ 取一次并缓存）', async () => {
    await ensureAtResources();
    await ensureAtResources();
    expect(mockSuggestHosts).toHaveBeenCalledTimes(1);
    expect(mockListChains).toHaveBeenCalledTimes(1);
    expect(mockListKnowledge).toHaveBeenCalledTimes(1);
    expect(mockListAutomations).toHaveBeenCalledTimes(1);
    expect(mockListExperts).toHaveBeenCalledTimes(1);
    expect(mockListRequirements).toHaveBeenCalledTimes(1);
    expect(mockListSessions).toHaveBeenCalledTimes(1);
  });

  it('非专家源全挂 ⇒ 仅剩专家候选（沿用现名册降级纪律），ensure 不抛', async () => {
    resetAtResourcesForTest();
    mockSuggestHosts.mockRejectedValue(new Error('boom'));
    mockListChains.mockRejectedValue(new Error('boom'));
    mockListKnowledge.mockRejectedValue(new Error('boom'));
    mockListAutomations.mockRejectedValue(new Error('boom'));
    mockListSkills.mockRejectedValue(new Error('boom'));
    mockListRequirements.mockRejectedValue(new Error('boom'));
    mockListSessions.mockRejectedValue(new Error('boom'));
    await expect(ensureAtResources()).resolves.toBeUndefined();
    expect(buildAtGroups('').map((g) => g.type)).toEqual(['expert']);
  });

  it('首载失败源下次 ensure 重试，成功源保持缓存不重复拉取（批D2 fix I-1）', async () => {
    resetAtResourcesForTest();
    mockListChains.mockRejectedValueOnce(new Error('boom')); // 只挂链源（瞬时抖动形状）
    await ensureAtResources();
    expect(mockListChains).toHaveBeenCalledTimes(1);
    expect(mockSuggestHosts).toHaveBeenCalledTimes(1);
    expect(buildAtGroups('').map((g) => g.type)).not.toContain('chain'); // 降级面：链组缺席
    // 二次 @（再触发 ensure）：只补失败源——重试成功候选恢复，成功源零重复打点
    await ensureAtResources();
    expect(mockListChains).toHaveBeenCalledTimes(2);
    expect(mockSuggestHosts).toHaveBeenCalledTimes(1);
    expect(buildAtGroups('').map((g) => g.type)).toContain('chain');
  });

  it('首载全挂后重试全补（批D2 fix I-1）：全源重试成功 → 九组恢复', async () => {
    resetAtResourcesForTest();
    mockSuggestHosts.mockRejectedValueOnce(new Error('boom'));
    mockListChains.mockRejectedValueOnce(new Error('boom'));
    mockListKnowledge.mockRejectedValueOnce(new Error('boom'));
    mockListAutomations.mockRejectedValueOnce(new Error('boom'));
    mockListSkills.mockRejectedValueOnce(new Error('boom'));
    mockListRequirements.mockRejectedValueOnce(new Error('boom'));
    mockListSessions.mockRejectedValueOnce(new Error('boom'));
    await expect(ensureAtResources()).resolves.toBeUndefined();
    expect(buildAtGroups('').map((g) => g.type)).toEqual(['expert']);
    await expect(ensureAtResources()).resolves.toBeUndefined();
    expect(buildAtGroups('').map((g) => g.type)).toEqual(['expert', 'host', 'cluster', 'chain', 'knowledge', 'skill', 'automation', 'requirement', 'run']);
  });

  it('未加载（尚未 ensure）时 buildAtGroups 返回空——面板不闪错', () => {
    expect(buildAtGroups('')).toEqual([]);
  });
});
