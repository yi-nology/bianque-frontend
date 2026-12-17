// 编辑器保存/发布分离回归：改描述 → 保存草稿只落修订（不发布）→ 发布切换运行版本。
// 覆盖 P0「保存=发布」拆分的主链路；画布几何/校验在各自单测，不在此重复。
//
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';
import type { ChainTemplateView } from '../../types/api';

const specYaml = `version: 3
slug: workflow/custom/demo
name: 演示链
nodes:
  - id: n1
    agent: platform/generalist
    instruction: 分析 {{sys.input}}
  - id: n2
    type: notify
    message: 完成：{{n1.output.summary}}
edges:
  - from: n1
    to: n2
`;

const chain = {
  id: 'c1',
  slug: 'workflow/custom/demo',
  name: '演示链',
  description: '旧描述',
  spec_yaml: specYaml,
  enabled: false,
  node_count: 2,
  created_by: 'user',
  created_at: '',
  updated_at: '',
  team_id: '',
} satisfies ChainTemplateView;

const versions = (revs: { rev: number; state: string }[]) => ({
  chain_id: 'c1',
  published_rev: 0,
  live_hash: 'live',
  drifted: false,
  revisions: revs.map((r) => ({ ...r, hash: `h${r.rev}`, created_at: '' })),
});

vi.mock('../../api/chains', () => ({
  getChainVersions: vi.fn(),
  saveChainDraft: vi.fn(),
  publishChain: vi.fn(),
  updateChain: vi.fn(),
  validateChain: vi.fn(),
  saveChainDraftNote: vi.fn(),
  nlDraftChain: vi.fn(),
}));
vi.mock('../../api/inventory', () => ({ listMcp: vi.fn().mockResolvedValue({ servers: [] }) }));

beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  })) as unknown as typeof window.matchMedia;
});

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function renderEditor() {
  const chainsApi = await import('../../api/chains');
  vi.mocked(chainsApi.getChainVersions).mockResolvedValue(versions([]) as never);
  vi.mocked(chainsApi.saveChainDraft).mockResolvedValue({ rev: 2 } as never);
  vi.mocked(chainsApi.publishChain).mockResolvedValue(versions([{ rev: 2, state: 'published' }]) as never);
  vi.mocked(chainsApi.updateChain).mockResolvedValue(undefined as never);
  const { ChainDagEditor } = await import('./ChainDagEditor');
  render(
    <AntApp>
      <ChainDagEditor open creating={false} chain={chain} onClose={() => {}} onSaved={() => {}} />
    </AntApp>,
  );
  await screen.findByText('编辑工作流：workflow/custom/demo');
  return chainsApi;
}

describe('ChainDagEditor 保存/发布分离', () => {
  it('保存草稿只落修订并保持编辑器打开；发布再切换运行版本', async () => {
    const api = await renderEditor();
    // 打开时无修订：发布禁用
    expect((screen.getByRole('button', { name: /发\s*布/ }) as HTMLButtonElement).disabled).toBe(true);

    const desc = screen.getByPlaceholderText('告警进来自动分诊，低置信才人工介入');
    fireEvent.change(desc, { target: { value: '新描述' } });

    const saveBtn = screen.getByRole('button', { name: '保存草稿' });
    await waitFor(() => expect((saveBtn as HTMLButtonElement).disabled).toBe(false));
    // 保存后服务端能查到草稿修订（发布按钮可点）
    vi.mocked(api.getChainVersions).mockResolvedValue(versions([{ rev: 2, state: 'draft' }]) as never);
    fireEvent.click(saveBtn);

    await waitFor(() => expect(api.saveChainDraft).toHaveBeenCalledTimes(1));
    expect(api.updateChain).toHaveBeenCalledWith('c1', expect.objectContaining({ description: '新描述', spec_yaml: chain.spec_yaml }));
    // 保存不触发发布
    expect(api.publishChain).not.toHaveBeenCalled();
    // 编辑器保持打开（标题仍在）
    expect(screen.getByText('编辑工作流：workflow/custom/demo')).toBeTruthy();

    await waitFor(() =>
      expect((screen.getByRole('button', { name: /发\s*布/ }) as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(screen.getByRole('button', { name: /发\s*布/ }));
    await waitFor(() => expect(api.publishChain).toHaveBeenCalledWith('c1'));
  }, 30000);

  it('节点库分组折叠 + 偏好持久化 + 节点右键菜单', async () => {
    await renderEditor();
    // 分组：节点分 4 组（分析与工具/流程控制/审批与处置/通知）
    expect(document.querySelectorAll('.dag-palette-group').length).toBeGreaterThanOrEqual(4);
    const heads = Array.from(document.querySelectorAll('.dag-palette-gh--toggle')) as HTMLButtonElement[];
    const notifyHead = heads.find((b) => (b.textContent ?? '').includes('通知'));
    expect(notifyHead).toBeTruthy();
    expect(screen.queryByRole('button', { name: /添加通知/ })).toBeTruthy();
    fireEvent.click(notifyHead!);
    expect(screen.queryByRole('button', { name: /添加通知/ })).toBeNull();
    expect(localStorage.getItem('bq-dag-palette-groups')).toContain('"notify":true');
    fireEvent.click(notifyHead!);
    expect(screen.queryByRole('button', { name: /添加通知/ })).toBeTruthy();

    // 节点库收起/展开偏好持久化
    fireEvent.click(screen.getByRole('button', { name: '收起节点库' }));
    expect(localStorage.getItem('bq-dag-palette-open')).toBe('0');
    fireEvent.click(screen.getByRole('button', { name: '展开节点库' }));
    expect(localStorage.getItem('bq-dag-palette-open')).toBe('1');

    // 右键节点：菜单打开 → 复制 → 节点 +1；再右键 → 删除 → 节点 -1
    expect(document.querySelectorAll('.dag-node').length).toBe(2);
    fireEvent.contextMenu(document.querySelectorAll('.dag-node')[0], { clientX: 120, clientY: 80 });
    expect(screen.getByRole('menu', { name: '节点操作' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: '复制节点' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.querySelectorAll('.dag-node').length).toBe(3);

    fireEvent.contextMenu(document.querySelectorAll('.dag-node')[2], { clientX: 100, clientY: 60 });
    fireEvent.click(screen.getByRole('menuitem', { name: '删除节点' }));
    expect(document.querySelectorAll('.dag-node').length).toBe(2);

    // 打开属性：右键菜单选中并打开检查器
    fireEvent.contextMenu(document.querySelectorAll('.dag-node')[0], { clientX: 90, clientY: 70 });
    fireEvent.click(screen.getByRole('menuitem', { name: '打开属性' }));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('编辑态 AI 修改：带 base_yaml 调 nl-draft，应用修改稿替换画布节点', async () => {
    const api = await renderEditor();
    const modifiedYaml = `version: 3
slug: workflow/custom/demo
name: 演示链
nodes:
  - id: n1
    agent: platform/generalist
    instruction: 分析 {{sys.input}}
  - id: n2
    type: notify
    message: 完成：{{n1.output.summary}}
  - id: n3
    type: approval
    prompt: 是否继续？
edges:
  - from: n1
    to: n2
  - from: n2
    to: n3
`;
    vi.mocked(api.nlDraftChain).mockResolvedValue({ ok: true, spec_yaml: modifiedYaml, issues: [], message: '' } as never);
    expect(screen.getByText('AI 修改工作流')).toBeTruthy();
    const input = screen.getByPlaceholderText('例：在最后加一个人工审批节点；把通知文案改成…');
    fireEvent.change(input, { target: { value: '在最后加一个人工审批节点' } });
    fireEvent.click(screen.getByRole('button', { name: '应用修改' }));
    await waitFor(() =>
      expect(api.nlDraftChain).toHaveBeenCalledWith(
        '在最后加一个人工审批节点',
        undefined,
        expect.stringContaining('slug: workflow/custom/demo'),
      ),
    );
    expect((await screen.findAllByText('应用修改并覆盖画布？')).length).toBeGreaterThan(0);
    const applyBtn = screen
      .getAllByRole('button')
      .find((b) => (b.textContent ?? '').replace(/\s+/g, '') === '应用');
    expect(applyBtn).toBeTruthy();
    fireEvent.click(applyBtn!);
    await waitFor(() => expect(document.querySelectorAll('.dag-node').length).toBe(3));
  });

  it('YAML 模式实时校验：解析错误/结构问题/通过即时显形', async () => {
    await renderEditor();
    fireEvent.click(screen.getByText('YAML'));
    const ta = screen.getByPlaceholderText('链定义 YAML（slug/version/nodes/edges）') as HTMLTextAreaElement;
    expect(ta).toBeTruthy();

    fireEvent.change(ta, { target: { value: 'version: [not-valid' } });
    expect(await screen.findByText('YAML 解析失败')).toBeTruthy();

    fireEvent.change(ta, {
      target: { value: 'version: 3\nslug: workflow/custom/demo\nname: 演示链\nnodes: []\nedges: []\n' },
    });
    expect(await screen.findByText(/无入口节点/)).toBeTruthy();

    fireEvent.change(ta, { target: { value: specYaml } });
    expect(await screen.findByText(/YAML 结构校验通过/)).toBeTruthy();
  });
});
