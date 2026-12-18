// activityFace 单测（LoopForge 活动面移植）：动作分型/目标摘要/聚组摘要/标签时态。
// 纯函数，无 DOM 依赖——与 ObservationFeed 渲染断言互补（这里钉判定矩阵）。
import { describe, expect, it } from 'vitest';
import {
  activityFace,
  activityGroupKind,
  activityGroupSummary,
  activityLabel,
  activityTarget,
  bareToolName,
} from './activityFace';

describe('bareToolName 命名空间剥离', () => {
  it('剥 mcp__server__tool 前缀与 agentflow 前缀；dot 名保留', () => {
    expect(bareToolName('mcp__askops__run_readonly_command')).toBe('run_readonly_command');
    expect(bareToolName('agentflow__web_search')).toBe('web_search');
    expect(bareToolName('ask-ops.run_readonly_command')).toBe('ask-ops.run_readonly_command');
    expect(bareToolName('')).toBe('');
  });
});

describe('activityFace 工具分型', () => {
  it('命令族：run_readonly_command(s)/run_approved_command/ssh_execute/ask-ops 前缀', () => {
    for (const tool of ['run_readonly_command', 'run_readonly_commands', 'run_approved_command', 'ssh_execute', 'ask-ops.run_readonly_command']) {
      expect(activityFace(tool)).toEqual({ kind: 'command', busy: '正在运行', done: '已运行' });
    }
  });

  it('技能/程序/定时/委派/计划/校验/搜索/读取/编辑/浏览各归其类', () => {
    expect(activityFace('use_skill')).toMatchObject({ kind: 'skill', busy: '正在加载技能', done: '已加载技能' });
    expect(activityFace('run_program')).toMatchObject({ kind: 'program', busy: '正在运行程序', done: '已运行程序' });
    expect(activityFace('cron_create')).toMatchObject({ kind: 'workflow', done: '已更新定时任务' });
    expect(activityFace('ask-ops.cron_delete')).toMatchObject({ kind: 'workflow', done: '已更新定时任务' });
    expect(activityFace('dispatch_agent')).toMatchObject({ kind: 'role', done: '已委派子任务' });
    expect(activityFace('dispatch_explore')).toMatchObject({ kind: 'role', busy: '正在委派子任务', done: '已委派子任务' });
    expect(activityFace('ask_user')).toMatchObject({ kind: 'role', busy: '正在等待你的回答', done: '已收到你的回答' });
    expect(activityFace('script_validate')).toMatchObject({ kind: 'verify', busy: '正在校验脚本', done: '已校验脚本' });
    expect(activityFace('todo_write')).toMatchObject({ kind: 'plan', done: '已更新计划' });
    expect(activityFace('verification')).toMatchObject({ kind: 'verify', done: '已验证' });
    expect(activityFace('web_search')).toMatchObject({ kind: 'web', busy: '正在浏览', done: '已浏览' });
    expect(activityFace('kb_search')).toMatchObject({ kind: 'search', done: '已搜索' });
    expect(activityFace('read_document')).toMatchObject({ kind: 'read', busy: '正在读取', done: '已读取' });
    expect(activityFace('write_file')).toMatchObject({ kind: 'edit', done: '已编辑' });
    expect(activityFace('insights_query_metrics')).toMatchObject({ kind: 'search', done: '已查询' });
    expect(activityFace('list_files')).toMatchObject({ kind: 'search', done: '已查看' });
  });

  it('未知工具回落通用调用短语', () => {
    expect(activityFace('sysprobe.a')).toEqual({ kind: 'tool', busy: '正在调用工具', done: '已调用工具' });
    expect(activityFace(undefined)).toEqual({ kind: 'tool', busy: '正在调用工具', done: '已调用工具' });
  });
});

describe('activityTarget 目标摘要', () => {
  it('读/写类路径取末段文件名；查询/主机/命令取对应语义字段', () => {
    expect(activityTarget('read_document', '{"file_path":"/etc/nginx/nginx.conf"}')).toBe('nginx.conf');
    expect(activityTarget('read_file', '{"path":"internal/service/a.go"}')).toBe('a.go');
    expect(activityTarget('web_search', '{"query":"磁盘告警"}')).toBe('磁盘告警');
    expect(activityTarget('probe_host', '{"host":"web-01"}')).toBe('web-01');
    expect(activityTarget('use_skill', '{"name":"brainstorming"}')).toBe('brainstorming');
    expect(activityTarget('dispatch_agent', '{"target":"k8s-expert","instruction":"查 pod"}')).toBe('k8s-expert');
    expect(activityTarget('dispatch_explore', '{"aspects":["GPU 驱动兼容","CSI 影响"]}')).toBe('GPU 驱动兼容');
    expect(activityTarget('ask_user', '{"question":"确认目标主机？","assumption":"localhost"}')).toBe('确认目标主机？');
    expect(activityTarget('sandbox_exec', '{"args":["bash","-lc","df -h"],"work_dir":"/tmp"}')).toBe('bash -lc df -h');
    expect(activityTarget('run_shell', '{"command":"df -h | head -5\\nsecond line"}')).toBe('df -h | head -5');
  });

  it('commands 数组：单条取原文，多条出条数；嵌套 arguments 字符串可解析', () => {
    expect(activityTarget('run_readonly_commands', '{"commands":["redis-cli ping"]}')).toBe('redis-cli ping');
    expect(activityTarget('run_readonly_commands', '{"commands":["a","b","c"]}')).toBe('3 条命令');
    expect(activityTarget('ask-ops.web_search', '{"arguments":"{\\"query\\":\\"oom\\"}"}')).toBe('oom');
  });

  it('非 JSON：仅命令/程序类保留原文；其余返回空；工具检索类永不带目标', () => {
    expect(activityTarget('run_shell', 'uptime -p')).toBe('uptime -p');
    expect(activityTarget('web_search', 'not-json')).toBe('');
    expect(activityTarget('toolsearch', '{"query":"x"}')).toBe('');
    expect(activityTarget('web_search', '{"query":"x"}')).not.toContain('mcp__');
  });

  it('解析不出可读字段返回空串（不把 JSON 原文当目标）', () => {
    expect(activityTarget('sysprobe.a', '{}')).toBe('');
    expect(activityTarget('sysprobe.a', '{"foo":"bar"}')).toBe('');
    expect(activityTarget('sysprobe.a', undefined)).toBe('');
  });

  it('超长目标截断到 120 字符', () => {
    const long = 'x'.repeat(200);
    expect(activityTarget('web_search', JSON.stringify({ query: long }))?.length).toBe(120);
  });
});

describe('activityLabel 动作标签时态', () => {
  it('pending 走进行时；完成走完成时', () => {
    expect(activityLabel('kb_search', { pending: true })).toBe('正在搜索');
    expect(activityLabel('kb_search', { pending: false })).toBe('已搜索');
  });

  it('命令类耗时 ≥1s 显示「已在 Xs 内运行」，不足 1s 仍已运行', () => {
    expect(activityLabel('run_readonly_command', { latencyMs: 2500 })).toBe('已在2.5s内运行');
    expect(activityLabel('run_readonly_command', { latencyMs: 300 })).toBe('已运行');
    expect(activityLabel('web_search', { latencyMs: 2500 })).toBe('已浏览');
  });
});

describe('activityGroupSummary 聚组折叠摘要', () => {
  it('按动作去重有序拼装，动作词归并成人话名词', () => {
    expect(activityGroupSummary(['run_shell', 'read_document'])).toBe('已运行命令、读取文件');
    expect(activityGroupSummary(['web_search', 'web_search', 'kb_search'])).toBe('已浏览网页、搜索代码');
    expect(activityGroupSummary(['run_shell', 'read_document'], { active: true })).toBe('正在运行命令、读取文件');
  });

  it('超过 3 类动作截断加「等」；空组按思考词表兜底', () => {
    const five = ['run_shell', 'read_file', 'write_file', 'web_search', 'todo_write'];
    expect(activityGroupSummary(five)).toBe('已运行命令、读取文件、编辑文件等');
    expect(activityGroupSummary([])).toBe('已思考');
    expect(activityGroupSummary([], { active: true })).toBe('正在思考');
  });
});

describe('activityGroupKind 组图标选择', () => {
  it('取组内出现最多的 kind；并列取先出现者；空组回 tool', () => {
    expect(activityGroupKind(['read_file', 'kb_search', 'read_document'])).toBe('read');
    expect(activityGroupKind(['kb_search', 'read_file'])).toBe('search');
    expect(activityGroupKind([])).toBe('tool');
  });
});
