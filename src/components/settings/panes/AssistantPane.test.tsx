// AssistantPane（0.20）：偏好回填、编辑保存载荷、匿名只读引导。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { useAuthStore } from '../../../store/authStore';
import type { UserPrefView } from '../../../types/api';

const pref: UserPrefView = { custom_rules: '回答用中文', thinking: 'on', policy_mode: 'plan' };
const getMyPreferences = vi.fn(async () => pref);
const updateMyPreferences = vi.fn(async (req: Partial<UserPrefView>) => ({
  pref: { custom_rules: req.custom_rules ?? '', thinking: req.thinking ?? '', policy_mode: req.policy_mode ?? '' },
}));

vi.mock('../../../api/auth', async (orig) => {
  const actual = await orig<typeof import('../../../api/auth')>();
  return { ...actual, getMyPreferences: () => getMyPreferences(), updateMyPreferences: (r: never) => updateMyPreferences(r) };
});

import { AssistantPane } from './AssistantPane';

describe('AssistantPane', () => {
  afterEach(() => {
    cleanup();
    useAuthStore.setState({ role: 'anonymous', identity: 'anon' });
    getMyPreferences.mockClear();
    updateMyPreferences.mockClear();
  });

  it('回填偏好并保存修改后的规则', async () => {
    useAuthStore.setState({ role: 'user', identity: 'alice' });
    render(<AntApp><AssistantPane /></AntApp>);
    const area = await screen.findByDisplayValue('回答用中文');
    fireEvent.change(area, { target: { value: '先给结论' } });
    fireEvent.click(screen.getByText('保存偏好'));
    await waitFor(() =>
      expect(updateMyPreferences).toHaveBeenCalledWith({ custom_rules: '先给结论', thinking: 'on', policy_mode: 'plan' }),
    );
  });

  it('匿名只渲染登录引导，不发请求', () => {
    useAuthStore.setState({ role: 'anonymous', identity: 'anon:c1' });
    render(<AntApp><AssistantPane /></AntApp>);
    expect(screen.getByText(/匿名身份不支持保存个人偏好/)).toBeTruthy();
    expect(getMyPreferences).not.toHaveBeenCalled();
  });
});