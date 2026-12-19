// @vitest-environment jsdom
// 输入台批次二百五十四单测：斜杠命令面板（/ 前缀弹白名单匹配项、点击执行模式切换、
// 精确匹配发送=本地动作不发送文本）+会话草稿持久化（敲入即落盘、重挂载恢复）。
// api 全 mock（retryDetail 走真 store 需 getSession——缺 mock 会崩 promise 并级联
// 后续用例，串扰实证于逐例隔离全绿/全量连跑互踩）；DOM 查询一律 container 域内，
// document 全局查会命中上一用例 message/modal 容器残留。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { Composer } from './Composer';
import { resetAtResourcesForTest } from './atResources';
import { listChains } from '../../api/chains';
import { suggestHosts } from '../../api/hosts';
import { listKnowledgeDocs } from '../../api/knowledge';
import * as sessionsApi from '../../api/sessions';
import { uploadFile } from '../../api/files';
import { useComposerDraftStore } from '../../store/composerDraftStore';
import { useAssetScopeStore } from '../../store/assetScopeStore';

// jsdom 没有 ResizeObserver：上传成功后待发附件芯片（@ant-design/x Attachments）
// 会触发 rc-resize-observer，缺桩会在测试结束后抛 unhandled error。
if (!('ResizeObserver' in globalThis)) {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

vi.mock('../../api/sessions', () => ({
  setSessionMode: vi.fn(() => Promise.resolve({ session_id: 's1', mode: 'quick' })),
  setSessionPolicyMode: vi.fn(() => Promise.resolve({ session_id: 's1', mode: 'plan' })),
  setSessionPinned: vi.fn(() => Promise.resolve({ session_id: 's1', pinned_expert: '' })),
  getSession: vi.fn(() => Promise.resolve({})),
  // 批D1 动作命令消费面（/compact /model /share /fork /rename 通道）
  compactSession: vi.fn(() => Promise.resolve({ session_id: 's1', compacted: true, summary: '', pending_count: 0 })),
  listModels: vi.fn(() => Promise.resolve({ items: [], anon_locked: false })),
  setSessionModel: vi.fn(() => Promise.resolve({ session_id: 's1', model_profile: '' })),
  renameSession: vi.fn(() => Promise.resolve(undefined)),
  forkSession: vi.fn(() => Promise.resolve({ session_id: 's2', case_id: 'c2' })),
  createSessionShare: vi.fn(() => Promise.resolve({ token: 'tok', session_id: 's1', created_at: '' })),
  // @ 候选新增「运行」源（LoopForge @ 搜索对齐）：listSessions 必须存在，否则 @ 首载同步抛错。
  listSessions: vi.fn(() => Promise.resolve({ items: [], next_cursor: '' })),
}));

vi.mock('../../api/experts', () => ({
  listExperts: vi.fn(() => Promise.resolve({ experts: [
    { slug: 'specialists/io-analysis', name: 'IO 分析', pack: '_shared', layer: '', kind: 'llm', enabled: true, route_priority: '', route_group: '', route_keywords: [] },
  ], groups: [], all_skills: [] })),
}));

// 批D2：@ 面板扩五类资源——四源 mock（专家已在上面）。jsdom 无 fetch，不 mock 会
// 打真网络；这里给最小种子让 chip 注入链路有实弹可打。
vi.mock('../../api/hosts', () => ({
  suggestHosts: vi.fn(() => Promise.resolve({
    hosts: [{ host: 'node-1', source: 'session', last_used: 0 }],
    clusters: ['prod-cluster'],
  })),
}));
vi.mock('../../api/chains', () => ({
  listChains: vi.fn(() => Promise.resolve({ chains: [
    { id: 'c1', slug: 'disk-full', name: '磁盘满排查', description: '', spec_yaml: '', enabled: true, node_count: 0, created_by: '', created_at: '', updated_at: '', team_id: '' },
  ] })),
}));
vi.mock('../../api/knowledge', () => ({
  listKnowledgeDocs: vi.fn(() => Promise.resolve({ total: 1, docs: [
    { name: 'runbook-disk.md', path: 'runbook-disk.md', source: 'manual', title: '磁盘处置手册', group: '', size_bytes: 0, updated_at: 0, team_slug: '', pack: '' },
  ] })),
}));
vi.mock('../../api/automations', () => ({
  listAutomations: vi.fn(() => Promise.resolve({ automations: [] })),
}));
// @ 候选新增「需求 / 技能」源（LoopForge @ 搜索对齐）：给空种子防真网。
vi.mock('../../api/requirements', () => ({
  listRequirements: vi.fn(() => Promise.resolve({ items: [], next_cursor: '' })),
}));
vi.mock('../../api/inventory', () => ({
  listSkills: vi.fn(() => Promise.resolve({ skills: [] })),
}));

vi.mock('../../api/files', () => ({
  uploadFile: vi.fn(),
  downloadFile: vi.fn(),
  humanSize: (n: number) => String(n),
}));

// 可用面接口（批 680）：@ 候选过滤会读 store；不 mock 会打真网络（jsdom 无 fetch 实现）。
vi.mock('../../api/assetScope', () => ({
  getMyAssetSurface: vi.fn(() => Promise.resolve({ packs: [], experts: [], mcps: [], skills: [] })),
  setMyAssetScope: vi.fn(() => Promise.resolve({ packs: [], experts: [], mcps: [], skills: [] })),
  getUserAssetSurface: vi.fn(),
  setUserAssetScope: vi.fn(),
}));

function mount(props?: Partial<React.ComponentProps<typeof Composer>>): { r: RenderResult; onSubmit: ReturnType<typeof vi.fn> } {
  const onSubmit = vi.fn(() => undefined);
  const r = render(
    <AntApp>
      <Composer sessionID="s1" onSubmit={onSubmit} {...props} />
    </AntApp>,
  );
  return { r, onSubmit };
}

function box(r: RenderResult): HTMLTextAreaElement {
  const el = r.container.querySelector('textarea') as HTMLTextAreaElement | null;
  if (!el) throw new Error('textarea 未挂载');
  return el;
}

// Sender 发送钮（@ant-design/x actions 区主按钮）——jsdom 下 Enter 合成事件不经其
// 内部键盘管线，点按钮走同一 onSubmit 回调链。
function clickSend(r: RenderResult) {
  const btn = r.container.querySelector('.ant-sender-actions-btn') as HTMLElement | null;
  if (!btn) throw new Error('Sender 发送钮未挂载');
  fireEvent.click(btn);
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  useComposerDraftStore.setState({ draft: '', seq: 0 });
  useAssetScopeStore.setState({ surface: null, loading: false });
  vi.clearAllMocks();
});

describe('Composer 斜杠命令（批次二百五十四）', () => {
  it('/快 弹匹配命令；点击执行模式切换且清空输入', async () => {
    const { r } = mount();
    fireEvent.change(box(r), { target: { value: '/快' } });
    const opt = await screen.findByRole('option', { name: /快答/ });
    fireEvent.click(opt);
    expect(sessionsApi.setSessionMode).toHaveBeenCalledWith('s1', 'quick');
    expect(box(r).value).toBe('');
  });

  it('精确命令点发送=本地动作不发送文本', async () => {
    const { r, onSubmit } = mount();
    fireEvent.change(box(r), { target: { value: '/深诊' } });
    clickSend(r);
    await waitFor(() => {
      expect(sessionsApi.setSessionMode).toHaveBeenCalledWith('s1', 'deep');
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('非命令文本发送照常规', async () => {
    const { r, onSubmit } = mount();
    fireEvent.change(box(r), { target: { value: '磁盘满了怎么办' } });
    clickSend(r);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('磁盘满了怎么办', []));
  });
});

describe('Composer 斜杠动作命令（批D1）', () => {
  it('/compact 执行即调 compactSession 并清空输入', async () => {
    const { r } = mount();
    fireEvent.change(box(r), { target: { value: '/compact' } });
    clickSend(r);
    await waitFor(() => expect(sessionsApi.compactSession).toHaveBeenCalledWith('s1'));
    expect(box(r).value).toBe('');
  });

  it('/policy plan 带参执行等价既有 /计划（同一 switchPolicy 通道）', async () => {
    const { r } = mount();
    fireEvent.change(box(r), { target: { value: '/policy plan' } });
    clickSend(r);
    await waitFor(() => expect(sessionsApi.setSessionPolicyMode).toHaveBeenCalledWith('s1', 'plan'));
  });

  it('running 时 /compact 面板灰显且执行被拦（提示等本轮结束，不打 API）', async () => {
    const { r } = mount({ running: true });
    fireEvent.change(box(r), { target: { value: '/compact' } });
    const opt = await screen.findByRole('option', { name: /\/compact/ });
    expect(opt.getAttribute('aria-disabled')).toBe('true');
    clickSend(r);
    await waitFor(() => expect(sessionsApi.compactSession).not.toHaveBeenCalled());
  });
});

describe('Composer @专家提及（批次二百五十五）', () => {
  it('@io 弹候选，点击钉扎=SetSessionPinned+剥 token', async () => {
    const { r } = mount();
    fireEvent.change(box(r), { target: { value: '@io' } });
    const opt = await screen.findByRole('option', { name: /io-analysis/ });
    fireEvent.click(opt);
    expect(sessionsApi.setSessionPinned).toHaveBeenCalledWith('s1', 'specialists/io-analysis');
    expect(box(r).value).toBe('');
  });

  // 批 680：@ 候选必须与「我的插件」同口径——本人关闭/管理员天花板内的专家不展示
  //（此前只过滤全局 enabled，选中才被服务端 400 打回）。
  it('本人已关闭的专家不出现在 @ 候选', async () => {
    useAssetScopeStore.setState({
      surface: {
        packs: [],
        experts: [{
          kind: 'expert', key: 'specialists/io-analysis', label: 'IO 分析', pack: '_shared',
          global_enabled: true, admin_denied: false, self_disabled: true, locked: false,
          effective_enabled: false,
        }],
        mcps: [],
        skills: [],
      } as never,
      loading: false,
    });
    const { r } = mount();
    fireEvent.change(box(r), { target: { value: '@io' } });
    await waitFor(() => expect(useAssetScopeStore.getState().surface).not.toBeNull());
    expect(screen.queryByRole('listbox', { name: '资源候选' })).toBeNull();
  });

  it('可用专家仍出现在 @ 候选', async () => {
    useAssetScopeStore.setState({
      surface: {
        packs: [],
        experts: [{
          kind: 'expert', key: 'specialists/io-analysis', label: 'IO 分析', pack: '_shared',
          global_enabled: true, admin_denied: false, self_disabled: false, locked: false,
          effective_enabled: true,
        }],
        mcps: [],
        skills: [],
      } as never,
      loading: false,
    });
    const { r } = mount();
    fireEvent.change(box(r), { target: { value: '@io' } });
    expect(await screen.findByRole('option', { name: /io-analysis/ })).toBeTruthy();
  });
});

describe('Composer @ 资源 chip 注入（批D2）', () => {
  it('@磁盘 点故障链候选：剥 @query 插 [@chain:slug] 纯文本，不发消息', async () => {
    const { r, onSubmit } = mount();
    fireEvent.change(box(r), { target: { value: '排查 @磁盘' } });
    const opt = await screen.findByRole('option', { name: /disk-full/ });
    fireEvent.click(opt);
    expect(box(r).value).toBe('排查 [@chain:disk-full]');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(sessionsApi.setSessionPinned).not.toHaveBeenCalled(); // 资源组不触发钉扎
  });

  it('键盘 Enter 注入当前资源候选（@nod 首中主机 node-1）', async () => {
    const { r, onSubmit } = mount();
    fireEvent.change(box(r), { target: { value: '@nod' } });
    expect(await screen.findByRole('listbox', { name: '资源候选' })).toBeTruthy();
    fireEvent.keyDown(box(r), { key: 'Enter' });
    await waitFor(() => expect(box(r).value).toBe('[@host:node-1]'));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('未加载窗口 Enter 不直发字面 @query，加载完成后恢复注入（批D2 fix M-1）', async () => {
    // 挂起三个有数据的源首载，制造 ensure 在途窗口（automations 空、专家即时回但
    // '@disk' 不命中，均不破窗口）；三源共用同一闸门，放行值按各自字段各取所需。
    resetAtResourcesForTest();
    let release!: (v: unknown) => void;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    vi.mocked(suggestHosts).mockImplementationOnce(() => gate as never);
    vi.mocked(listChains).mockImplementationOnce(() => gate as never);
    vi.mocked(listKnowledgeDocs).mockImplementationOnce(() => gate as never);
    const { r, onSubmit } = mount();
    fireEvent.change(box(r), { target: { value: '@disk' } });
    // 窗口内：面板未开，Enter 被吞——字面 @query 不当消息发
    fireEvent.keyDown(box(r), { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(box(r).value).toBe('@disk');
    // 加载完成：面板开出，Enter 恢复注入语义
    release({
      hosts: [{ host: 'node-1', source: 'session', last_used: 0 }],
      clusters: ['prod-cluster'],
      chains: [
        { id: 'c1', slug: 'disk-full', name: '磁盘满排查', description: '', spec_yaml: '', enabled: true, node_count: 0, created_by: '', created_at: '', updated_at: '', team_id: '' },
      ],
      docs: [
        { name: 'runbook-disk.md', path: 'runbook-disk.md', source: 'manual', title: '磁盘处置手册', group: '', size_bytes: 0, updated_at: 0, team_slug: '', pack: '' },
      ],
    });
    expect(await screen.findByRole('option', { name: /disk-full/ })).toBeTruthy();
    fireEvent.keyDown(box(r), { key: 'Enter' });
    await waitFor(() => expect(box(r).value).toBe('[@chain:disk-full]'));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('Composer 目标占位符显示契约（批次二百六十一）', () => {
  it('非终端态+目标待确认：占位符索取目标', () => {
    const { r } = mount({ targetPending: true, terminal: false });
    expect(box(r).placeholder).toContain('回复选项序号，或直接输入目标');
  });

  it('终端态 target_pending 是潜伏位：占位符不索目标（实弹 sess-1010-akyekwwv）', () => {
    const { r } = mount({ targetPending: true, terminal: true });
    expect(box(r).placeholder).toContain('这台机器有新问题？');
    expect(box(r).placeholder).not.toContain('回复选项序号');
  });
});

describe('Composer 候选键盘导航（批次623）', () => {
  it('斜杠面板：↑/↓ 移动高亮，Enter 执行当前项且不发消息', async () => {
    const { r, onSubmit } = mount();
    fireEvent.change(box(r), { target: { value: '/' } });
    expect(await screen.findByRole('listbox', { name: '斜杠命令' })).toBeTruthy();
    fireEvent.keyDown(box(r), { key: 'ArrowDown' }); // 第 2 项=/快答
    fireEvent.keyDown(box(r), { key: 'Enter' });
    await waitFor(() => expect(sessionsApi.setSessionMode).toHaveBeenCalledWith('s1', 'quick'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(box(r).value).toBe('');
  });

  it('@ 面板：Enter 选中当前候选=钉扎并剥 token，不发消息', async () => {
    const { r, onSubmit } = mount();
    fireEvent.change(box(r), { target: { value: '@io' } });
    expect(await screen.findByRole('listbox', { name: '资源候选' })).toBeTruthy();
    fireEvent.keyDown(box(r), { key: 'Enter' });
    await waitFor(() => expect(sessionsApi.setSessionPinned).toHaveBeenCalledWith('s1', 'specialists/io-analysis'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(box(r).value).toBe('');
  });

  it('Esc 收起候选面板（不改已输入文本）', async () => {
    const { r } = mount();
    fireEvent.change(box(r), { target: { value: '/快' } });
    expect(await screen.findByRole('listbox', { name: '斜杠命令' })).toBeTruthy();
    fireEvent.keyDown(box(r), { key: 'Escape' });
    expect(screen.queryByRole('listbox', { name: '斜杠命令' })).toBeNull();
    expect(box(r).value).toBe('/快');
  });
});

describe('Composer 拖拽/粘贴上传（批次628）', () => {
  const att = { file_id: 'f1', filename: 'a.log', size: 3 } as never;

  it('拖入文件走同一上传通道', async () => {
    vi.mocked(uploadFile).mockResolvedValue(att);
    const { r } = mount();
    const file = new File(['log'], 'a.log', { type: 'text/plain' });
    fireEvent.drop(r.container.querySelector('.composer-dock')!, { dataTransfer: { files: [file] } });
    await waitFor(() => expect(uploadFile).toHaveBeenCalledWith(file));
  });

  it('粘贴文件同样上传', async () => {
    vi.mocked(uploadFile).mockResolvedValue(att);
    const { r } = mount();
    const file = new File(['log'], 'a.log', { type: 'text/plain' });
    fireEvent.paste(box(r), { clipboardData: { files: [file], getData: () => '' } });
    await waitFor(() => expect(uploadFile).toHaveBeenCalledWith(file));
  });

  it('文件悬停显示「松开上传」覆盖提示', () => {
    const { r } = mount();
    fireEvent.dragOver(r.container.querySelector('.composer-dock')!, { dataTransfer: { types: ['Files'] } });
    expect(screen.getByText('松开上传文件')).toBeTruthy();
  });
});

describe('Composer 会话草稿（批次二百五十四）', () => {
  it('敲入即落盘、重挂载恢复', async () => {
    const { r } = mount();
    fireEvent.change(box(r), { target: { value: '一半的故障描述' } });
    expect(localStorage.getItem('bq-composer-draft:s1')).toBe('一半的故障描述');
    cleanup();
    const again = mount();
    await waitFor(() => expect(box(again.r).value).toBe('一半的故障描述'));
  });

  it('发送成功清空草稿', async () => {
    const { r } = mount();
    fireEvent.change(box(r), { target: { value: '发掉我' } });
    clickSend(r);
    await waitFor(() => expect(localStorage.getItem('bq-composer-draft:s1')).toBeNull());
  });
});

describe('Composer 输入历史与字数提示（批三百，octop 对标）', () => {  it('空输入 ↑/↓ 翻查历史：↑最近→更早，↓前翻，过最新一档退出回空', () => {
    localStorage.setItem('bq-composer-hist:s1', JSON.stringify(['第一条排查', '第二条排查']));
    const { r } = mount();
    const ta = box(r);
    fireEvent.keyDown(ta, { key: 'ArrowUp' });
    expect(ta.value).toBe('第二条排查');
    fireEvent.keyDown(ta, { key: 'ArrowUp' });
    expect(ta.value).toBe('第一条排查');
    fireEvent.keyDown(ta, { key: 'ArrowDown' });
    expect(ta.value).toBe('第二条排查');
    fireEvent.keyDown(ta, { key: 'ArrowDown' });
    expect(ta.value).toBe(''); // 过最新一档=退出翻查回空
  });

  it('非空输入不启动翻查（编辑中草稿不被翻查顶掉）', () => {
    localStorage.setItem('bq-composer-hist:s1', JSON.stringify(['旧输入']));
    const { r } = mount();
    fireEvent.change(box(r), { target: { value: '正在打的字' } });
    fireEvent.keyDown(box(r), { key: 'ArrowUp' });
    expect(box(r).value).toBe('正在打的字');
  });

  it('成功发送入史（相邻重复去重）；字数提示随输入非空显形', async () => {
    const { r, onSubmit } = mount();
    fireEvent.change(box(r), { target: { value: '内存排查' } });
    expect(r.container.textContent).toContain('4 字');
    clickSend(r);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('内存排查', []));
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem('bq-composer-hist:s1') ?? '[]')).toEqual(['内存排查']),
    );
    fireEvent.change(box(r), { target: { value: '内存排查' } });
    clickSend(r);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(JSON.parse(localStorage.getItem('bq-composer-hist:s1') ?? '[]')).toEqual(['内存排查']); // 相邻重复不入史
    expect(within(r.container).queryByText(/\d+ 字$/)).toBeNull(); // 发送清空后计数隐去
  });
});

describe('Composer Esc 中断快捷键（批次六百三十九，ZCode escapeStop 对标）', () => {
  it('运行中只渲染一颗「停止」钮（批647 F3：批639 Tooltip 化时残留裸钮重复渲染）', () => {
    const onStop = vi.fn();
    const { r } = mount({ running: true, onStop });
    const stops = Array.from(r.container.querySelectorAll('button')).filter((b) => (b.textContent ?? '').trim() === '停止');
    expect(stops).toHaveLength(1);
  });

  it('运行中+输入空+面板关 ⇒ Esc=停止编排', () => {
    const onStop = vi.fn();
    const { r } = mount({ running: true, onStop });
    fireEvent.keyDown(box(r), { key: 'Escape' });
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('输入非空不触发（误停守卫：有字时 Esc 不停轮）', () => {
    const onStop = vi.fn();
    const { r } = mount({ running: true, onStop });
    fireEvent.change(box(r), { target: { value: '补充信息' } });
    fireEvent.keyDown(box(r), { key: 'Escape' });
    expect(onStop).not.toHaveBeenCalled();
  });

  it('非运行态 Esc 不停止', () => {
    const onStop = vi.fn();
    const { r } = mount({ running: false, onStop });
    fireEvent.keyDown(box(r), { key: 'Escape' });
    expect(onStop).not.toHaveBeenCalled();
  });

  it('斜杠面板打开时 Esc 只收面板不停轮（面板语义优先）', async () => {
    const onStop = vi.fn();
    const { r } = mount({ running: true, onStop });
    fireEvent.change(box(r), { target: { value: '/快' } });
    expect(await screen.findByRole('listbox', { name: '斜杠命令' })).toBeTruthy();
    fireEvent.keyDown(box(r), { key: 'Escape' });
    expect(screen.queryByRole('listbox', { name: '斜杠命令' })).toBeNull();
    expect(onStop).not.toHaveBeenCalled();
  });
});

describe('工作流暂停/继续（#28，entry=chain）', () => {
  it('运行中+canPause：渲染一颗暂停钮并回调 onPause', () => {
    const onPause = vi.fn();
    const { r } = mount({ running: true, canPause: true, onPause });
    const btns = Array.from(r.container.querySelectorAll('button')).filter((b) => (b.textContent ?? '').trim() === '暂停');
    expect(btns).toHaveLength(1);
    fireEvent.click(btns[0]);
    expect(onPause).toHaveBeenCalledTimes(1);
  });

  it('非工作流（canPause=false）：不渲染暂停钮', () => {
    const { r } = mount({ running: true });
    const btns = Array.from(r.container.querySelectorAll('button')).filter((b) => (b.textContent ?? '').trim() === '暂停');
    expect(btns).toHaveLength(0);
  });

  it('paused：显示继续钮并回调 onResume（此时不再渲染停止/暂停簇）', () => {
    const onResume = vi.fn();
    const { r } = mount({ running: false, paused: true, canPause: true, onResume });
    expect(within(r.container).getByText(/已暂停/)).toBeTruthy();
    const resumes = Array.from(r.container.querySelectorAll('button')).filter((b) => (b.textContent ?? '').trim() === '继续');
    expect(resumes).toHaveLength(1);
    fireEvent.click(resumes[0]);
    expect(onResume).toHaveBeenCalledTimes(1);
    const stops = Array.from(r.container.querySelectorAll('button')).filter((b) => (b.textContent ?? '').trim() === '停止');
    expect(stops).toHaveLength(0);
  });
});
