// 复制工作流弹窗：预填/校验、YAML 改写、团队归属、legacy 拒绝与落库调用契约。
//
// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { load } from 'js-yaml';
import type { ChainTemplateView } from '../../types/api';
import type { ComponentProps } from 'react';

const { getChainMock, createChainMock, saveChainDraftMock, listTeamsMock, myTeamsMock } = vi.hoisted(() => ({
  getChainMock: vi.fn(),
  createChainMock: vi.fn(),
  saveChainDraftMock: vi.fn(),
  listTeamsMock: vi.fn(async () => ({ items: [{ slug: 'team-a', name: 'A 队' }] })),
  myTeamsMock: vi.fn(async () => ({ slugs: ['team-a'] })),
}));

vi.mock('../../api/chains', () => ({
  getChain: getChainMock,
  createChain: createChainMock,
  saveChainDraft: saveChainDraftMock,
}));
vi.mock('../../api/teams', () => ({
  listTeams: listTeamsMock,
  myTeams: myTeamsMock,
}));

import { useAuthStore } from '../../store/authStore';
import { CloneChainModal } from './CloneChainModal';

const SRC_YAML = `slug: workflow/custom/disk-check
name: 磁盘检查
description: 原描述
version: 3
route_priority: P5
route_group: storage
route_keywords: ["磁盘检查"]
nodes:
  - id: n1
    title: 入口
    agent: specialists/disk
  - id: n2
    type: notify
    title: 通知
    message: 完成
edges:
  - from: n1
    to: n2
`;

const SRC: ChainTemplateView = {
  id: 'c1',
  slug: 'workflow/custom/disk-check',
  name: '磁盘检查',
  description: '原描述',
  spec_yaml: SRC_YAML,
  enabled: true,
  node_count: 2,
  created_by: 'admin',
  created_at: '',
  updated_at: '',
  team_id: '',
};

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
  useAuthStore.setState({ role: 'admin' });
  getChainMock.mockReset().mockResolvedValue(SRC);
  createChainMock.mockReset().mockResolvedValue({ chain: { ...SRC, id: 'c2', slug: 'workflow/custom/disk-check-copy' } });
  saveChainDraftMock.mockReset().mockResolvedValue({ rev: 1 });
  listTeamsMock.mockClear();
  myTeamsMock.mockClear();
});

afterEach(cleanup);

function renderModal(over: Partial<ComponentProps<typeof CloneChainModal>> = {}) {
  const onCancel = vi.fn();
  const onCreated = vi.fn();
  render(
    <AntApp>
      <CloneChainModal
        open
        source={SRC}
        existingSlugs={['workflow/custom/disk-check', 'workflow/custom/other']}
        onCancel={onCancel}
        onCreated={onCreated}
        {...over}
      />
    </AntApp>,
  );
  return { onCancel, onCreated };
}

describe('CloneChainModal', () => {
  it('预填副本名称/slug；提交改写 YAML 身份字段并保留图定义与路由声明', async () => {
    const { onCreated, onCancel } = renderModal();
    await waitFor(() => expect(getChainMock).toHaveBeenCalledWith('c1'));
    const name = (await screen.findByDisplayValue('磁盘检查 副本')) as HTMLInputElement;
    expect(name).toBeTruthy();
    expect((screen.getByDisplayValue('workflow/custom/disk-check-copy') as HTMLInputElement).value).toBe(
      'workflow/custom/disk-check-copy',
    );
    const submit = (await screen.findByRole('button', { name: '复制并创建' })) as HTMLButtonElement;
    await waitFor(() => expect(submit.disabled).toBe(false));
    fireEvent.click(submit);
    await waitFor(() => expect(createChainMock).toHaveBeenCalledTimes(1));
    const req = createChainMock.mock.calls[0][0] as {
      slug: string;
      name: string;
      description: string;
      spec_yaml: string;
      team_id: string;
    };
    expect(req.slug).toBe('workflow/custom/disk-check-copy');
    expect(req.name).toBe('磁盘检查 副本');
    expect(req.team_id).toBe('');
    const doc = load(req.spec_yaml) as Record<string, unknown>;
    expect(doc.slug).toBe('workflow/custom/disk-check-copy');
    expect(doc.name).toBe('磁盘检查 副本');
    expect(doc.route_priority).toBe('P5');
    expect((doc.nodes as unknown[]).length).toBe(2);
    expect((doc.edges as unknown[]).length).toBe(1);
    await waitFor(() => expect(saveChainDraftMock).toHaveBeenCalledTimes(1));
    expect(saveChainDraftMock.mock.calls[0][1]).toBe(req.spec_yaml);
    expect(saveChainDraftMock.mock.calls[0][2]).toContain('workflow/custom/disk-check');
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('workflow/custom/disk-check-copy'));
    await waitFor(() => expect(onCancel).toHaveBeenCalled());
  });

  it('slug 重复或格式非法时禁用提交', async () => {
    renderModal();
    const slug = (await screen.findByDisplayValue('workflow/custom/disk-check-copy')) as HTMLInputElement;
    fireEvent.change(slug, { target: { value: 'workflow/custom/other' } });
    expect(await screen.findByText(/该 slug 已被现有工作流占用/)).toBeTruthy();
    expect((screen.getByRole('button', { name: '复制并创建' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(slug, { target: { value: 'bad slug' } });
    expect(await screen.findByText('格式须匹配 workflow/custom/[a-z0-9-]+')).toBeTruthy();
    expect((screen.getByRole('button', { name: '复制并创建' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('源工作流为 v2 旧模型时拒绝复制并禁用提交', async () => {
    getChainMock.mockResolvedValue({
      ...SRC,
      spec_yaml: 'slug: workflow/custom/old\nname: old\nversion: 2\nsteps: []\n',
    });
    renderModal();
    expect(await screen.findByText('无法复制该工作流')).toBeTruthy();
    expect(screen.getByText(/v2 旧模型/)).toBeTruthy();
    expect((screen.getByRole('button', { name: '复制并创建' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('包链（pack: 来源）直接用列表 spec_yaml 复制，不调用 getChain', async () => {
    const packSrc: ChainTemplateView = { ...SRC, id: SRC.slug, created_by: 'pack:os-basics' };
    getChainMock.mockRejectedValue(new Error('pack chain getChain should not be called'));
    renderModal({ source: packSrc });
    const submit = (await screen.findByRole('button', { name: '复制并创建' })) as HTMLButtonElement;
    await waitFor(() => expect(submit.disabled).toBe(false));
    expect(getChainMock).not.toHaveBeenCalled();
    fireEvent.click(submit);
    await waitFor(() => expect(createChainMock).toHaveBeenCalledTimes(1));
    expect((createChainMock.mock.calls[0][0] as { slug: string }).slug).toBe('workflow/custom/disk-check-copy');
  });

  it('非管理员默认挂本队，提交带 team_id', async () => {
    useAuthStore.setState({ role: 'user' });
    createChainMock.mockResolvedValue({
      chain: { ...SRC, id: 'c3', slug: 'workflow/custom/disk-check-copy', team_id: 'team-a' },
    });
    renderModal();
    await waitFor(() => expect(myTeamsMock).toHaveBeenCalled());
    const submit = (await screen.findByRole('button', { name: '复制并创建' })) as HTMLButtonElement;
    await waitFor(() => expect(submit.disabled).toBe(false));
    fireEvent.click(submit);
    await waitFor(() => expect(createChainMock).toHaveBeenCalledTimes(1));
    expect((createChainMock.mock.calls[0][0] as { team_id: string }).team_id).toBe('team-a');
  });
});
