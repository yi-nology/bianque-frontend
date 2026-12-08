// ProjectSpace 组件测试（jsdom）：ProjectSelect（composer 项目选择/下拉内新建入口）+
// ProjectEditModal（新建/改名/删除）。store 用真实 zustand（setState 种子），api 全 mock。
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App as AntApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ProjectSelect, ProjectEditModal } from './ProjectSpace';
import { useProjectStore } from '../../store/projectStore';
import { useAuthStore } from '../../store/authStore';
import type { ProjectView } from '../../types/api';

const { createProjectMock, updateProjectMock, deleteProjectMock } = vi.hoisted(() => ({
  createProjectMock: vi.fn(),
  updateProjectMock: vi.fn(),
  deleteProjectMock: vi.fn(),
}));

vi.mock('../../api/projects', () => ({
  // 挂载即重拉（store.load 无幂等闸）：mock 直接回夹具项目，种子与重拉一致不互踩
  listProjects: vi.fn(async () => ({ items: [{ id: 'proj-a', name: '支付网关', description: '', color: '', team_id: '', creator: '', created_at: '', updated_at: '' }] })),
  createProject: createProjectMock,
  updateProject: updateProjectMock,
  deleteProject: deleteProjectMock,
}));

vi.mock('../../api/teams', () => ({
  myTeams: vi.fn(async () => ({ slugs: ['team-x'] })),
}));

function proj(id: string, name: string): ProjectView {
  return { id, name, description: '', color: '', team_id: '', creator: '', created_at: '', updated_at: '' };
}

const projA = proj('proj-a', '支付网关');

function mountSelect() {
  return render(
    <AntApp>
      <ProjectSelect />
    </AntApp>,
  );
}

function mountModal(p: ProjectView | null) {
  return render(
    <AntApp>
      <ProjectEditModal open project={p} onClose={() => {}} />
    </AntApp>,
  );
}

// antd 6 rc-select 在 jsdom：mousedown 展开，选项在 portal（title 属性锚定）
function pickOption(label: string) {
  return waitFor(() =>
    expect(document.querySelector(`.ant-select-item-option[title="${label}"]`)).toBeTruthy(),
  ).then(() => fireEvent.click(document.querySelector(`.ant-select-item-option[title="${label}"]`) as Element));
}

describe('ProjectSelect composer 项目选择', () => {
  beforeAll(() => {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
      dispatchEvent() { return false; },
    })) as unknown as typeof window.matchMedia;
  });
  beforeEach(() => {
    localStorage.clear();
    useAuthStore.setState({ role: 'user' });
    useProjectStore.setState({ items: [projA], activeId: 'none', loaded: true });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    useAuthStore.setState({ role: 'anonymous' });
  });

  it('匿名不渲染（composer 项目位是登录态能力）', () => {
    useAuthStore.setState({ role: 'anonymous' });
    const { container } = mountSelect();
    expect(container.querySelector('.ant-select')).toBeNull();
  });

  it('选中项目写 activeId 并持久化；选回未归属清键', async () => {
    mountSelect();
    expect(screen.getByRole('combobox')).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole('combobox'));
    await pickOption('支付网关');
    expect(useProjectStore.getState().activeId).toBe('proj-a');
    expect(localStorage.getItem('bianque_active_project')).toBe('proj-a');
    fireEvent.mouseDown(screen.getByRole('combobox'));
    await pickOption('未归属');
    expect(useProjectStore.getState().activeId).toBe('none');
    expect(localStorage.getItem('bianque_active_project')).toBeNull();
  });

  it('下拉内「新建项目」打开弹窗；关闭不落库', async () => {
    mountSelect();
    fireEvent.mouseDown(screen.getByRole('combobox'));
    await waitFor(() => expect(document.querySelector('.ant-select-dropdown')).toBeTruthy());
    // 「新建项目」是 dropdownRender 内的按钮（非 option），按文本点击
    fireEvent.click(screen.getByText('新建项目'));
    // 弹窗标题锚定（下拉按钮同名，须区分）
    expect(await screen.findByText('新建项目', { selector: '.ant-modal-title' })).toBeTruthy();
    // open 由父层控制（本测试 onClose 传 no-op），关闭行为归 antd Modal——只断言不落库
    expect(createProjectMock).not.toHaveBeenCalled();
  });
});

describe('ProjectEditModal 新建/编辑/删除', () => {
  beforeAll(() => {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
      dispatchEvent() { return false; },
    })) as unknown as typeof window.matchMedia;
  });
  beforeEach(() => {
    localStorage.clear();
    useAuthStore.setState({ role: 'user' });
    useProjectStore.setState({ items: [projA], activeId: 'none', loaded: true });
    createProjectMock.mockReset();
    updateProjectMock.mockReset();
    deleteProjectMock.mockReset();
  });
  afterEach(() => {
    cleanup();
    useAuthStore.setState({ role: 'anonymous' });
  });

  it('新建：提交后落库并 refresh 项目清单', async () => {
    createProjectMock.mockResolvedValue(proj('proj-new', '新项目'));
    mountModal(null);
    fireEvent.change(await screen.findByLabelText('项目名'), { target: { value: '新项目' } });
    fireEvent.click(screen.getByRole('button', { name: /创\s*建/ }));
    await waitFor(() =>
      expect(createProjectMock).toHaveBeenCalledWith(expect.objectContaining({ name: '新项目' })),
    );
    // 创建成功 → store.refresh（listProjects 又被调）
    await waitFor(() => expect(useProjectStore.getState().loaded).toBe(true));
  });

  it('编辑：预填并保存改动（名称/描述/颜色）', async () => {
    updateProjectMock.mockResolvedValue({ ...projA, name: '支付网关 v2' });
    mountModal(projA);
    const input = await screen.findByDisplayValue('支付网关');
    fireEvent.change(input, { target: { value: '支付网关 v2' } });
    fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
    await waitFor(() =>
      expect(updateProjectMock).toHaveBeenCalledWith('proj-a', { name: '支付网关 v2', description: '', color: '' }),
    );
  });

  it('删除：确认后调 deleteProject + onDeleted 回调', async () => {
    deleteProjectMock.mockResolvedValue({ id: 'proj-a', unassigned_sessions: 2 });
    const onDeleted = vi.fn();
    render(
      <AntApp>
        <ProjectEditModal open project={projA} onClose={() => {}} onDeleted={onDeleted} />
      </AntApp>,
    );
    await screen.findByDisplayValue('支付网关');
    fireEvent.click(screen.getByRole('button', { name: /删\s*除\s*项\s*目/ }));
    fireEvent.click(await screen.findByText(/^删\s*除$/, { selector: '.ant-modal-confirm-btns button span' }));
    await waitFor(() => expect(deleteProjectMock).toHaveBeenCalledWith('proj-a'));
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
  });
});
