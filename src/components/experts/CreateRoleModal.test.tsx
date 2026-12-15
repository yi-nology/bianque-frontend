// 新建专业角色弹窗：预置联动、必填拦截、提交 payload 契约（走既有 POST /experts）。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

const { createExpertMock, listPluginsMock, loadExpertsMock } = vi.hoisted(() => ({
  createExpertMock: vi.fn(),
  listPluginsMock: vi.fn(async () => ({ plugins: [{ name: 'os-basics' }, { name: 'redis-toolkit' }] })),
  loadExpertsMock: vi.fn(async () => undefined),
}));
vi.mock('../../api/assets', () => ({ createExpert: createExpertMock }));
vi.mock('../../api/plugins', () => ({ listPlugins: listPluginsMock }));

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
    loadExpertsMock.mockClear();
    listPluginsMock.mockClear();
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
});
