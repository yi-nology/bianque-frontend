// AccessKeysView 组件测试（0.14.0，对齐 LoopForge access）：
//  ① 列表显名称/前缀/状态；
//  ② 创建：填名称 → 调 create（缺省 30 天）→ 明文只在「已创建」弹窗出现；
//  ③ 撤销调 DELETE；
//  ④ 空态/路由注册。
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../api/access', () => ({
  listAccessTokens: vi.fn(async () => ({ items: [] })),
  createAccessToken: vi.fn(async () => ({ token: {}, secret: '' })),
  revokeAccessToken: vi.fn(async () => ({ revoked: true })),
}));

import { AccessKeysView } from './AccessKeysView';
import { createAccessToken, listAccessTokens, revokeAccessToken } from '../../api/access';
import type { AccessTokenView } from '../../api/access';
import { ROUTES, VIEW_SUBTITLES } from '../../routes';

const row = (over: Partial<AccessTokenView> = {}): AccessTokenView => ({
  id: 1,
  name: 'CI 脚本',
  prefix: 'bqpat_abc123',
  username: 'admin',
  expires_at: new Date(Date.now() + 86400_000).toISOString(),
  created_at: '2026-01-01T00:00:00+08:00',
  ...over,
});

const renderView = () =>
  render(
    <AntApp>
      <AccessKeysView />
    </AntApp>,
  );

describe('AccessKeysView 访问密钥页（0.14.0）', () => {
  beforeAll(() => {
    window.matchMedia = ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
      dispatchEvent() { return false; },
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('列表显名称/前缀/有效状态', async () => {
    vi.mocked(listAccessTokens).mockResolvedValue({ items: [row()] });
    renderView();
    expect(await screen.findByText('CI 脚本')).toBeTruthy();
    expect(screen.getByText('bqpat_abc123…')).toBeTruthy();
    expect(screen.getByText('有效')).toBeTruthy();
  });

  it('创建：缺省 30 天，明文只在一次性弹窗出现', async () => {
    vi.mocked(listAccessTokens).mockResolvedValue({ items: [] });
    vi.mocked(createAccessToken).mockResolvedValue({
      token: row({ name: '部署脚本', prefix: 'bqpat_xyz' }),
      secret: 'bqpat_xyz_secret_plaintext',
    });
    renderView();
    expect(await screen.findByText('暂无访问密钥')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /新建密钥/ }));
    await waitFor(() => expect(screen.getByLabelText('名称')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '部署脚本' } });
    fireEvent.click(screen.getByRole('button', { name: /创\s*建/ }));
    await waitFor(() => expect(createAccessToken).toHaveBeenCalledWith('部署脚本', 30));
    expect(await screen.findByDisplayValue('bqpat_xyz_secret_plaintext')).toBeTruthy();
    expect(screen.getByText(/明文唯一一次展示/)).toBeTruthy();
  });

  it('撤销调 revoke（confirm 后）', async () => {
    vi.mocked(listAccessTokens).mockResolvedValue({ items: [row()] });
    renderView();
    await screen.findByText('CI 脚本');
    fireEvent.click(screen.getByRole('button', { name: '撤销' }));
    // 行按钮与 Popconfirm 确认按钮同名（antd 会同时挂载）⇒ 取最后一个=确认。
    const confirms = await screen.findAllByRole('button', { name: /^撤\s*销$/ });
    fireEvent.click(confirms[confirms.length - 1]);
    await waitFor(() => expect(revokeAccessToken).toHaveBeenCalledWith(1));
  });

  it('已撤销行不再给撤销入口', async () => {
    vi.mocked(listAccessTokens).mockResolvedValue({ items: [row({ revoked_at: '2026-01-02T00:00:00+08:00' })] });
    renderView();
    expect(await screen.findByText('已撤销')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '撤销' })).toBeNull();
  });

  it('路由注册（个人可用的管理段）+ 副标题', () => {
    const r = ROUTES.find((x) => x.key === 'access');
    expect(r).toBeTruthy();
    expect(r && 'adminOnly' in r ? r.adminOnly : false).toBe(false);
    expect(VIEW_SUBTITLES.access).toBeTruthy();
  });
});