// 一句话创建抽屉：默认类型/归属包（专家页入口默认 expert + _shared）与落盘调用契约。
// @vitest-environment jsdom
import { App as AntApp, ConfigProvider } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OneShotDrawer } from './OneShotDrawer';

const { createExpert, nlAssetDraft } = vi.hoisted(() => ({
  createExpert: vi.fn(),
  nlAssetDraft: vi.fn(),
}));
vi.mock('../../api/assets', () => ({
  createExpert,
  createPack: vi.fn(),
  nlAssetDraft,
}));
vi.mock('../../api/chains', () => ({ createChain: vi.fn() }));
vi.mock('../../api/inventory', () => ({ createSkill: vi.fn() }));
vi.mock('../../api/plugins', () => ({ listPlugins: async () => ({ plugins: [] }) }));

afterEach(() => cleanup());

function Drawer() {
  return (
    <ConfigProvider>
      <AntApp>
        <OneShotDrawer open initialType="expert" initialPack="_shared" onClose={() => {}} />
      </AntApp>
    </ConfigProvider>
  );
}

describe('OneShotDrawer', () => {
  beforeEach(() => {
    createExpert.mockReset();
    nlAssetDraft.mockReset();
    createExpert.mockResolvedValue({ slug: 'specialists/redis-expert', ok: true });
    nlAssetDraft.mockResolvedValue({
      ok: true,
      name: 'specialists/redis-expert',
      content: 'slug: specialists/redis-expert\nname: Redis 专家\n',
      prompt: '你是 Redis 专家。',
      spec_yaml: '',
      message: '',
      issues: [],
    });
  });

  it('专家页入口默认选中专家类型与 _shared 平台级归属包', async () => {
    render(<Drawer />);
    await waitFor(() => expect(document.querySelector('input[type="radio"]:checked')).toBeTruthy());
    const checked = document.querySelector('input[type="radio"]:checked') as HTMLInputElement | null;
    expect(checked?.value).toBe('expert');
    await waitFor(() => expect(screen.getByText('_shared（平台级）')).toBeTruthy());
  });

  it('生成草稿后确认落盘：按草稿 slug 末段作为目录名创建专家', async () => {
    const { container } = render(<Drawer />);
    fireEvent.change(screen.getByPlaceholderText(/一句话说清要造什么/), { target: { value: '造个 Redis 专家' } });
    fireEvent.click(screen.getByRole('button', { name: /生成草稿/ }));
    await waitFor(() =>
      expect(nlAssetDraft).toHaveBeenCalledWith({ text: '造个 Redis 专家', type: 'expert', pack: '_shared' }),
    );
    const commitBtn = await waitFor(() => {
      const b = screen.getByRole('button', { name: /创建并生效/ }) as HTMLButtonElement;
      expect(b.disabled).toBe(false);
      return b;
    });
    fireEvent.click(commitBtn);
    await waitFor(() => expect(createExpert).toHaveBeenCalledTimes(1));
    expect(createExpert.mock.calls[0][0]).toMatchObject({ pack: '_shared', dir: 'redis-expert' });
    expect(container).toBeTruthy();
  });
});
