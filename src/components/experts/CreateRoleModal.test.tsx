// 新建专业角色弹窗：预置联动、必填拦截、提交 payload 契约（走既有 POST /experts）。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { load } from 'js-yaml';

const { createExpertMock, deleteExpertMock, getExpertContentMock, getExpertRevisionsMock, setExpertContentMock, listPluginsMock, listMcpMock, loadExpertsMock } = vi.hoisted(() => ({
  createExpertMock: vi.fn(),
  deleteExpertMock: vi.fn(),
  getExpertContentMock: vi.fn(),
  getExpertRevisionsMock: vi.fn(),
  setExpertContentMock: vi.fn(),
  listPluginsMock: vi.fn(async () => ({ plugins: [{ name: 'os-basics' }, { name: 'redis-toolkit' }] })),
  listMcpMock: vi.fn(async () => ({
    servers: [
      { name: 'platform', enabled: true, tools: ['dispatch_agent'], declared_tools: ['dispatch_agent'] },
      { name: 'sysprobe', enabled: false, tools: ['collect', 'grep'], declared_tools: ['collect', 'grep'] },
    ],
  })),
  loadExpertsMock: vi.fn(async () => undefined),
}));
vi.mock('../../api/assets', () => ({ createExpert: createExpertMock }));
vi.mock('../../api/plugins', () => ({ listPlugins: listPluginsMock }));
vi.mock('../../api/inventory', () => ({ listMcp: listMcpMock }));
vi.mock('../../api/experts', async (orig) => {
  const actual = await orig<typeof import('../../api/experts')>();
  return {
    ...actual,
    getExpertContent: getExpertContentMock,
    getExpertRevisions: getExpertRevisionsMock,
    setExpertContent: setExpertContentMock,
    deleteExpert: deleteExpertMock,
  };
});

import { useExpertsStore } from '../../store/expertsStore';
import { CreateRoleModal } from './CreateRoleModal';

const GROUPS = ['system', 'storage', 'network', 'security', 'kubernetes', 'tooling', 'knowledge', 'consulting'];

function mount(onCancel = vi.fn()) {
  render(
    <AntApp>
      <CreateRoleModal open onCancel={onCancel} />
    </AntApp>,
  );
  return { onCancel };
}

describe('CreateRoleModal', () => {
  beforeEach(() => {
    createExpertMock.mockReset();
    deleteExpertMock.mockReset();
    getExpertContentMock.mockReset();
    getExpertRevisionsMock.mockReset();
    setExpertContentMock.mockReset();
    loadExpertsMock.mockClear();
    listPluginsMock.mockClear();
    listMcpMock.mockClear();
    useExpertsStore.setState({
      groups: GROUPS,
      allSkills: [
        { name: 'skill-a', description: '技能 A', version: '1.0.0', maturity: 'stable', version_required: '', optional: false, provides: [] },
      ],
      loadExperts: loadExpertsMock,
    });
  });
  afterEach(() => cleanup());

  it('默认加载首张运维预置并回填表单', async () => {
    mount();
    await waitFor(() => expect(screen.getByDisplayValue('SRE 运维工程师')).toBeTruthy());
    expect((screen.getByDisplayValue('sre-engineer') as HTMLInputElement).value).toBe('sre-engineer');
    expect(screen.getAllByText('产品与数据').length).toBeGreaterThan(0);
    expect(screen.getByText('产品经理')).toBeTruthy();
  });

  it('切换场景预置回填对应角色并按既有接口创建', async () => {
    createExpertMock.mockResolvedValue({ slug: 'specialists/product-manager', path: '_shared/product-manager/agent.yaml' });
    const { onCancel } = mount();
    await waitFor(() => expect(screen.getByDisplayValue('SRE 运维工程师')).toBeTruthy());

    fireEvent.click(screen.getByText('产品经理').closest('button')!);
    expect(screen.getByDisplayValue('产品经理')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '创建并热生效' }));

    await waitFor(() =>
      expect(createExpertMock).toHaveBeenCalledWith(
        expect.objectContaining({
          pack: '_shared',
          dir: 'product-manager',
          prompt: expect.stringContaining('产品经理'),
          content: expect.stringContaining('slug: "specialists/product-manager"'),
        }),
      ),
    );
    const req = createExpertMock.mock.calls[0][0] as { content: string };
    expect(req.content).toContain('target_scope: none');
    expect(req.content).toContain('route_group: consulting');
    await waitFor(() => expect(loadExpertsMock).toHaveBeenCalled());
    await waitFor(() => expect(onCancel).toHaveBeenCalled());
  });

  it('空白角色缺必填项时提交按钮禁用', async () => {
    mount();
    await waitFor(() => expect(screen.getByDisplayValue('SRE 运维工程师')).toBeTruthy());
    fireEvent.click(screen.getByText('空白角色').closest('button')!);
    const submit = screen.getByRole('button', { name: '创建并热生效' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
  });

  it('编辑模式：读取角色定义、原位更新字段并保留未编辑字段', async () => {
    const editYAML = `slug: specialists/sre-engineer
name: SRE 运维工程师
layer: expert
kind: llm
temperature: 0.35
max_iterations: 24
prompt_file: prompt.md
tools:
  - server: platform
    allow: [dispatch_agent]
pluggable: true
route_priority: P6
route_group: system
route_keywords: ["SRE 值班"]
symptoms: ["线上抖动"]
route_desc: "可靠性"
dispatch_allow: ["specialists/a"]
spawnable_by: ["platform/orchestrator"]
`;
    getExpertContentMock.mockResolvedValue({
      slug: 'specialists/sre-engineer',
      name: 'SRE 运维工程师',
      pack: '_shared',
      dir: 'sre-engineer',
      content: editYAML,
      prompt: '原始提示词。',
      editable: true,
      editable_reason: '',
    });
    setExpertContentMock.mockResolvedValue({ slug: 'specialists/sre-engineer', path: '_shared/sre-engineer/agent.yaml' });
    const onCancel = vi.fn();
    render(
      <AntApp>
        <CreateRoleModal open editingSlug="specialists/sre-engineer" onCancel={onCancel} />
      </AntApp>,
    );
    await waitFor(() => expect(screen.getByDisplayValue('SRE 运维工程师')).toBeTruthy());
    expect(screen.getByDisplayValue('原始提示词。')).toBeTruthy();
    expect(screen.queryByText('从场景预置开始')).toBeNull();
    expect(screen.getByText('MCP 工具授权（可选）')).toBeTruthy();
    expect(screen.getByText('协作授权：可委派对象（dispatch_allow，可选）')).toBeTruthy();

    fireEvent.change(screen.getByDisplayValue('SRE 运维工程师'), { target: { value: 'SRE 专家' } });
    fireEvent.change(screen.getByDisplayValue('原始提示词。'), { target: { value: '新提示词。' } });
    fireEvent.click(screen.getByRole('button', { name: '保存并热生效' }));

    await waitFor(() => expect(setExpertContentMock).toHaveBeenCalledTimes(1));
    const req = setExpertContentMock.mock.calls[0][0] as { slug: string; content: string; prompt: string };
    expect(req.slug).toBe('specialists/sre-engineer');
    expect(req.prompt).toBe('新提示词。');
    const doc = load(req.content) as Record<string, unknown>;
    expect(doc.slug).toBe('specialists/sre-engineer');
    expect(doc.name).toBe('SRE 专家');
    expect(doc.route_group).toBe('system');
    expect(doc.route_desc).toBe('可靠性');
    expect(doc.route_keywords).toEqual(['SRE 值班']);
    expect(doc.symptoms).toEqual(['线上抖动']);
    expect(doc.temperature).toBe(0.35);
    expect(doc.tools).toEqual([{ server: 'platform', allow: ['dispatch_agent'] }]);
    expect(doc.target_scope).toBeUndefined();
    expect(doc.dispatch_allow).toEqual(['specialists/a']);
    expect(doc.spawnable_by).toEqual(['platform/orchestrator']);
    await waitFor(() => expect(loadExpertsMock).toHaveBeenCalled());
    await waitFor(() => expect(onCancel).toHaveBeenCalled());
  });

  it('编辑模式：不可编辑角色显示原因并禁用保存', async () => {
    getExpertContentMock.mockResolvedValue({
      slug: 'workflow/x',
      name: '治理角色',
      pack: '_shared',
      dir: 'x',
      content: '',
      prompt: '',
      editable: false,
      editable_reason: '平台治理定义不支持在此编辑',
    });
    render(
      <AntApp>
        <CreateRoleModal open editingSlug="workflow/x" onCancel={vi.fn()} />
      </AntApp>,
    );
    expect(await screen.findByText('平台治理定义不支持在此编辑')).toBeTruthy();
    expect(screen.getByText('该角色不可在此编辑')).toBeTruthy();
    const submit = screen.getByRole('button', { name: '保存并热生效' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /删\s*除\s*角\s*色/ })).toBeNull();
  });

  it('克隆模式：读取源角色、清空关键词、改新目录并保留未编辑字段', async () => {
    const srcYAML = `slug: specialists/sre-engineer
name: SRE 运维工程师
layer: expert
kind: llm
temperature: 0.35
max_iterations: 24
prompt_file: prompt.md
tools:
  - server: platform
    allow: [dispatch_agent]
pluggable: true
route_priority: P6
route_group: system
route_keywords: ["SRE 值班"]
symptoms: ["线上抖动"]
route_desc: "可靠性"
`;
    getExpertContentMock.mockResolvedValue({
      slug: 'specialists/sre-engineer',
      name: 'SRE 运维工程师',
      pack: '_shared',
      dir: 'sre-engineer',
      content: srcYAML,
      prompt: '原始提示词。',
      editable: true,
      editable_reason: '',
    });
    createExpertMock.mockResolvedValue({ slug: 'specialists/sre-engineer-copy', path: '_shared/sre-engineer-copy/agent.yaml' });
    const onCancel = vi.fn();
    render(
      <AntApp>
        <CreateRoleModal open cloneFromSlug="specialists/sre-engineer" onCancel={onCancel} />
      </AntApp>,
    );
    await waitFor(() => expect(screen.getByDisplayValue('SRE 运维工程师 副本')).toBeTruthy());
    expect(screen.getByText('克隆专业角色')).toBeTruthy();
    expect((screen.getByDisplayValue('sre-engineer-copy') as HTMLInputElement).value).toBe('sre-engineer-copy');
    // 关键词已清空（避免同优先级冲突）→ 未填前不可提交
    expect((screen.getByRole('button', { name: '创建并热生效' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText('逗号或顿号分隔，例如：SRE 值班、故障根因排查'), {
      target: { value: '副本触发词' },
    });
    fireEvent.click(screen.getByRole('button', { name: '创建并热生效' }));

    await waitFor(() => expect(createExpertMock).toHaveBeenCalledTimes(1));
    const req = createExpertMock.mock.calls[0][0] as { pack: string; dir: string; content: string; prompt: string };
    expect(req.pack).toBe('_shared');
    expect(req.dir).toBe('sre-engineer-copy');
    expect(req.prompt).toBe('原始提示词。');
    const doc = load(req.content) as Record<string, unknown>;
    expect(doc.slug).toBe('specialists/sre-engineer-copy');
    expect(doc.name).toBe('SRE 运维工程师 副本');
    expect(doc.route_group).toBe('system');
    expect(doc.route_keywords).toEqual(['副本触发词']);
    expect(doc.symptoms).toBeUndefined();
    expect(doc.tools).toEqual([{ server: 'platform', allow: ['dispatch_agent'] }]);
    expect(doc.temperature).toBe(0.35);
    await waitFor(() => expect(loadExpertsMock).toHaveBeenCalled());
    await waitFor(() => expect(onCancel).toHaveBeenCalled());
  });

  it('编辑模式：版本历史可载入旧版本并保存', async () => {
    getExpertContentMock.mockResolvedValue({
      slug: 'specialists/sre-engineer',
      name: 'SRE 运维工程师',
      pack: '_shared',
      dir: 'sre-engineer',
      content:
        'slug: specialists/sre-engineer\nname: SRE 运维工程师\nlayer: expert\nkind: llm\ntemperature: 0.2\nmax_iterations: 24\nprompt_file: prompt.md\npluggable: true\nroute_priority: P6\nroute_group: system\nroute_keywords: ["SRE 值班"]\nroute_desc: "可靠性"\n',
      prompt: '当前提示词',
      editable: true,
      editable_reason: '',
    });
    getExpertRevisionsMock.mockResolvedValue({
      slug: 'specialists/sre-engineer',
      revisions: [
        {
          id: '20261216-100000.000000000',
          created_at: '2026-12-16 10:00:00',
          content:
            'slug: specialists/sre-engineer\nname: 历史角色\nlayer: expert\nkind: llm\ntemperature: 0.3\nmax_iterations: 30\nprompt_file: prompt.md\npluggable: true\nroute_priority: P6\nroute_group: system\nroute_keywords: ["历史词"]\nroute_desc: "历史职责"\n',
          prompt: '历史提示词',
        },
      ],
    });
    setExpertContentMock.mockResolvedValue({ slug: 'specialists/sre-engineer', path: '_shared/sre-engineer/agent.yaml' });
    const onCancel = vi.fn();
    render(
      <AntApp>
        <CreateRoleModal open editingSlug="specialists/sre-engineer" onCancel={onCancel} />
      </AntApp>,
    );
    await waitFor(() => expect(screen.getByDisplayValue('SRE 运维工程师')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '版本历史' }));
    expect(await screen.findByText('2026-12-16 10:00:00')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '载入此版本' }));
    await waitFor(() => expect(screen.getByDisplayValue('历史角色')).toBeTruthy());
    expect(screen.getByDisplayValue('历史提示词')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '保存并热生效' }));
    await waitFor(() => expect(setExpertContentMock).toHaveBeenCalledTimes(1));
    const req = setExpertContentMock.mock.calls[0][0] as { content: string; prompt: string };
    expect(req.prompt).toBe('历史提示词');
    const doc = load(req.content) as Record<string, unknown>;
    expect(doc.name).toBe('历史角色');
    expect(doc.route_keywords).toEqual(['历史词']);
    expect(doc.temperature).toBe(0.3);
    expect(doc.max_iterations).toBe(30);
  });

  it('编辑模式：平台级自定义角色可删除（确认后调删除接口）', async () => {
    getExpertContentMock.mockResolvedValue({
      slug: 'specialists/sre-engineer',
      name: 'SRE 运维工程师',
      pack: '_shared',
      dir: 'sre-engineer',
      content:
        'slug: specialists/sre-engineer\nname: SRE 运维工程师\nlayer: expert\nkind: llm\ntemperature: 0.2\nmax_iterations: 24\nprompt_file: prompt.md\npluggable: true\nroute_priority: P6\nroute_group: system\nroute_keywords: ["SRE 值班"]\nroute_desc: "可靠性"\n',
      prompt: '提示词',
      editable: true,
      editable_reason: '',
    });
    deleteExpertMock.mockResolvedValue({ slug: 'specialists/sre-engineer', trash_path: '_trash/expert-sre-engineer-1' });
    const onCancel = vi.fn();
    render(
      <AntApp>
        <CreateRoleModal open editingSlug="specialists/sre-engineer" onCancel={onCancel} />
      </AntApp>,
    );
    await waitFor(() => expect(screen.getByDisplayValue('SRE 运维工程师')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /删\s*除\s*角\s*色/ }));
    expect((await screen.findAllByText('删除角色「SRE 运维工程师」？')).length).toBeGreaterThan(0);
    const ok = screen
      .getAllByRole('button')
      .find((b) => (b.textContent ?? '').replace(/\s+/g, '') === '删除');
    expect(ok).toBeTruthy();
    fireEvent.click(ok!);
    await waitFor(() => expect(deleteExpertMock).toHaveBeenCalledWith('specialists/sre-engineer'));
    await waitFor(() => expect(loadExpertsMock).toHaveBeenCalled());
    await waitFor(() => expect(onCancel).toHaveBeenCalled());
  });
});
