// template.ts -- new document/step/node templates (editor scaffold).


import type { ChainSpecVM, GraphNodeVM } from './types';
import { GRAPH_CASE_DEFAULT, GRAPH_VERSION } from './types';


// 新节点出厂值：插入即基本成形（未选专家/工具由校验清单红字提示补齐）。


// ── 图模型（v3）：YAML ↔ 图 ──


// 新图节点出厂值（插入即基本成形；未选专家/工具由校验清单红字提示补齐）。
export function newGraphNode(type: string, id: string): GraphNodeVM {
  const base: GraphNodeVM = { id, type };
  switch (type) {
    case 'agent':
      return { ...base, agent: '', instruction: '处理 {{sys.input}}' };
    case 'tool':
      return { ...base, tool: '' };
    case 'condition':
      // 必有 default 兜底 case（Go GraphCaseDefault）——出厂即合法骨架
      return {
        ...base,
        cases: [
          { id: 'low', when: { field: 'confidence', op: 'eq', value: 'low' } },
          { id: GRAPH_CASE_DEFAULT },
        ],
      };
    case 'approval':
      return { ...base, prompt: '是否继续执行？' };
    case 'notify':
      return { ...base, message: '工作流完成' };
    case 'execute':
      return { ...base, reason: '恢复处置', steps: [''], rollback: '' };
    case 'chain':
      return { ...base, chain: '' };
    default:
      return { ...base, type: 'agent', agent: '', instruction: '处理 {{sys.input}}' };
  }
}

// 图模型新链出厂模板（v3：一条「分析 → 条件闸 → 通知」的最小合法图）。


// ── 新建工作流起始模板（LoopForge SOP 向导的「选择起点」对位）──────────────
//
// 每个模板都是**保存前零问题**的最小合法 v3 图（除 blank——空白画布刻意保留
// 「无入口」校验，提示用户先加节点）。通用专家 platform/generalist 由 _shared
// 包出厂提供，与 templateGraphSpec 同一前提。
export type StarterTemplateId = 'analysis' | 'triage' | 'patrol' | 'disposal' | 'research' | 'review' | 'blank' | 'ai';

export interface StarterTemplateMeta {
  id: StarterTemplateId;
  name: string;
  desc: string;
  nodeCount: number;
  edgeCount: number;
}

export const STARTER_TEMPLATES: StarterTemplateMeta[] = [
  {
    id: 'analysis',
    name: '分析-审批流',
    desc: '专家分析 → 置信度低转人工闸门 → 通知；出厂默认结构',
    nodeCount: 4,
    edgeCount: 4,
  },
  {
    id: 'triage',
    name: '告警分诊流',
    desc: '专家分诊 → 按级别分流 → 各自通知，不汇合',
    nodeCount: 4,
    edgeCount: 3,
  },
  {
    id: 'patrol',
    name: '巡检-通知流',
    desc: '只读巡检 → 汇总结果通知；最短可用闭环',
    nodeCount: 2,
    edgeCount: 1,
  },
  {
    id: 'disposal',
    name: '处置-审批流',
    desc: '分析 → 人工审批 → 预置命令处置（带回滚说明）',
    nodeCount: 3,
    edgeCount: 2,
  },
  {
    id: 'research',
    name: '调研报告流',
    desc: '通用专家调研资料 → 人工确认结论 → 通知交付（不限运维场景）',
    nodeCount: 3,
    edgeCount: 2,
  },
  {
    id: 'review',
    name: '内容审校流',
    desc: '通用专家撰写初稿 → 人工审校 → 通知定稿（文档/方案通用）',
    nodeCount: 3,
    edgeCount: 2,
  },
  {
    id: 'ai',
    name: 'AI 一句话生成',
    desc: '进入画布后用自然语言生成草稿，再人工审阅',
    nodeCount: 4,
    edgeCount: 4,
  },
  {
    id: 'blank',
    name: '空白画布',
    desc: '从零开始，按需添加节点并连线',
    nodeCount: 0,
    edgeCount: 0,
  },
];

// starterGraphSpec 按模板 id 产出图；ai 复用分析模板，由编辑器聚焦「一句话创建」。
export function starterGraphSpec(id: StarterTemplateId, slug: string, name: string, description: string): ChainSpecVM {
  switch (id) {
    case 'triage':
      return triageGraphSpec(slug, name, description);
    case 'patrol':
      return patrolGraphSpec(slug, name, description);
    case 'disposal':
      return disposalGraphSpec(slug, name, description);
    case 'research':
      return researchGraphSpec(slug, name, description);
    case 'review':
      return reviewGraphSpec(slug, name, description);
    case 'blank':
      return blankGraphSpec(slug, name, description);
    case 'analysis':
    case 'ai':
    default:
      return templateGraphSpec(slug, name, description);
  }
}

export function blankGraphSpec(slug: string, name: string, description: string): ChainSpecVM {
  const s = templateGraphSpec(slug, name, description);
  s.nodes = [];
  s.edges = [];
  return s;
}

export function patrolGraphSpec(slug: string, name: string, description: string): ChainSpecVM {
  const s = templateGraphSpec(slug, name, description);
  s.nodes = [
    { id: 'n1', type: 'agent', agent: 'platform/generalist', instruction: '对 {{sys.input}} 做一次只读巡检，输出结论与置信度' },
    { id: 'n2', type: 'notify', message: '巡检完成：{{n1.output.summary}}' },
  ];
  s.edges = [{ from: 'n1', to: 'n2' }];
  return s;
}

export function triageGraphSpec(slug: string, name: string, description: string): ChainSpecVM {
  const s = templateGraphSpec(slug, name, description);
  s.nodes = [
    { id: 'n1', type: 'agent', agent: 'platform/generalist', instruction: '对 {{sys.input}} 做分诊，输出级别（high/normal）与依据' },
    {
      id: 'n2',
      type: 'condition',
      cases: [
        { id: 'high', when: { field: 'n1.output.level', op: 'eq', value: 'high' } },
        { id: GRAPH_CASE_DEFAULT },
      ],
    },
    { id: 'n3', type: 'notify', message: '高优事项：{{n1.output.summary}}' },
    { id: 'n4', type: 'notify', message: '分诊完成：{{n1.output.summary}}' },
  ];
  s.edges = [
    { from: 'n1', to: 'n2' },
    { from: 'n2', port: 'high', to: 'n3' },
    { from: 'n2', port: GRAPH_CASE_DEFAULT, to: 'n4' },
  ];
  return s;
}

export function disposalGraphSpec(slug: string, name: string, description: string): ChainSpecVM {
  const s = templateGraphSpec(slug, name, description);
  s.nodes = [
    { id: 'n1', type: 'agent', agent: 'platform/generalist', instruction: '分析 {{sys.input}} 并给出只读处置方案' },
    { id: 'n2', type: 'approval', prompt: '是否按分析方案执行处置？' },
    {
      id: 'n3',
      type: 'execute',
      reason: '按审批结论执行处置',
      steps: ['uptime'],
      rollback: '人工复核后按回滚步骤恢复',
    },
  ];
  s.edges = [
    { from: 'n1', to: 'n2' },
    { from: 'n2', to: 'n3' },
  ];
  return s;
}

// 通用场景模板（不限运维）：调研报告流——调研 → 人工确认 → 通知交付。
export function researchGraphSpec(slug: string, name: string, description: string): ChainSpecVM {
  const s = templateGraphSpec(slug, name, description);
  s.nodes = [
    {
      id: 'n1',
      type: 'agent',
      agent: 'platform/generalist',
      instruction: '围绕 {{sys.input}} 做资料调研，输出结构化结论、依据与待确认项',
    },
    { id: 'n2', type: 'approval', prompt: '调研结论是否确认并进入交付？' },
    { id: 'n3', type: 'notify', message: '调研完成：{{n1.output.summary}}' },
  ];
  s.edges = [
    { from: 'n1', to: 'n2' },
    { from: 'n2', to: 'n3' },
  ];
  return s;
}

// 通用场景模板（不限运维）：内容审校流——撰写初稿 → 人工审校 → 通知定稿。
export function reviewGraphSpec(slug: string, name: string, description: string): ChainSpecVM {
  const s = templateGraphSpec(slug, name, description);
  s.nodes = [
    {
      id: 'n1',
      type: 'agent',
      agent: 'platform/generalist',
      instruction: '根据 {{sys.input}} 产出初稿，写清结构、要点与待确认项',
    },
    { id: 'n2', type: 'approval', prompt: '初稿是否审校通过？' },
    { id: 'n3', type: 'notify', message: '内容定稿：{{n1.output.summary}}' },
  ];
  s.edges = [
    { from: 'n1', to: 'n2' },
    { from: 'n2', to: 'n3' },
  ];
  return s;
}

// 图模型新链出厂模板（v3：一条「分析 → 条件闸 → 通知」的最小合法图）。
export function templateGraphSpec(slug: string, name: string, description: string): ChainSpecVM {
  return {
    slug,
    name,
    description,
    version: GRAPH_VERSION,
    route_priority: '',
    route_group: '',
    route_keywords: [],
    symptoms: [],
    route_desc: '',
    nodes: [
      // ⚠️ agent 必须**有值**：空 agent 会被校验判「agent 节点缺 agent」⇒
      // 新建链点保存仍被拒（批次四百二十一）。给平台自带的通用专家
      // （platform/generalist 在 _shared 包里 ⇒ 生产必有）⇒ 出厂模板**零问题**、
      // 新建即可保存；用户可自行改成别的专家。
      { id: 'n1', type: 'agent', agent: 'platform/generalist', instruction: '针对 {{sys.input}} 做分析' },
      {
        id: 'n2',
        type: 'condition',
        cases: [
          { id: 'low', when: { field: 'n1.output.confidence', op: 'eq', value: 'low' } },
          { id: GRAPH_CASE_DEFAULT },
        ],
      },
      { id: 'n3', type: 'approval', prompt: '自动分析置信度不足，是否继续深度诊断？' },
      { id: 'n4', type: 'notify', message: '工作流完成：{{n1.output.summary}}' },
    ],
    edges: [
      { from: 'n1', to: 'n2' },
      { from: 'n2', port: 'low', to: 'n3' },
      { from: 'n2', port: GRAPH_CASE_DEFAULT, to: 'n4' },
      { from: 'n3', to: 'n4' },
    ],
  };
}

