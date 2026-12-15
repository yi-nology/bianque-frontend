// @vitest-environment jsdom
// 设置二级侧栏（LF 设置导航对位）：分组/角色可见性/定时任务独立路由入口。
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SettingsSidebar } from './SettingsSidebar';
import { useAuthStore } from '../../store/authStore';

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

afterEach(() => {
  cleanup();
  window.location.hash = '';
  useAuthStore.setState({ role: 'anonymous', identity: 'anon' });
});

describe('SettingsSidebar', () => {
  it('按 LF 语义分组，并保留既有设置深链键', () => {
    useAuthStore.setState({ role: 'admin', identity: 'tester' });
    window.location.hash = '#/settings?tab=appearance';
    render(<SettingsSidebar view="settings" />);
    for (const label of ['个人', '平台', 'Agent 能力', '运行与任务', '项目与团队', '开放与平台']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    for (const label of ['外观', 'AI 助手', '专家', '定时任务', '执行机器', '访问密钥']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
  });

  it('非 admin 隐藏平台段与 adminOnly 资产项', () => {
    useAuthStore.setState({ role: 'user', identity: 'u1' });
    window.location.hash = '#/settings?tab=appearance';
    render(<SettingsSidebar view="settings" />);
    expect(screen.queryByText('治理')).toBeNull();
    expect(screen.queryByText('执行机器')).toBeNull();
    expect(screen.getByText('访问密钥')).toBeTruthy();
  });

  it('定时任务走独立路由 #/schedules，不写设置 tab', () => {
    useAuthStore.setState({ role: 'admin', identity: 'tester' });
    window.location.hash = '#/settings?tab=appearance';
    render(<SettingsSidebar view="settings" />);
    fireEvent.click(screen.getByRole('button', { name: /定时任务/ }));
    expect(window.location.hash).toBe('#/schedules');
  });
});
