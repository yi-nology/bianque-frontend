// Welcome 欢迎台组件测试（jsdom）：starter 卡渲染与点击直发、偏好策略预填（0.21 LoopForge 首页对齐）。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

const { createSessionMock, prefsMock, expertsMock } = vi.hoisted(() => ({
  createSessionMock: vi.fn(),
  prefsMock: vi.fn(async () => ({ custom_rules: '', thinking: '', policy_mode: '' })),
  expertsMock: vi.fn(async () => ({ experts: [], groups: [], all_skills: [] })),
}));
vi.mock('../../api/sessions', () => ({ createSession: createSessionMock }));
vi.mock('../../api/auth', async (orig) => {
  const actual = await orig<typeof import('../../api/auth')>();
  return { ...actual, getMyPreferences: prefsMock };
});
vi.mock('../../api/experts', async (orig) => {
  const actual = await orig<typeof import('../../api/experts')>();
  return { ...actual, listExperts: expertsMock };
});

import { useAuthStore } from '../../store/authStore';
import { Welcome, greetingOf } from './Welcome';

describe('greetingOf 分时问候词表（批次六百三十九，ZCode 分档对标）', () => {
  it('六档边界逐档钉住', () => {
    expect(greetingOf(5)).toBe('早上好');
    expect(greetingOf(8)).toBe('早上好');
    expect(greetingOf(9)).toBe('上午好');
    expect(greetingOf(11)).toBe('上午好');
    expect(greetingOf(12)).toBe('中午好');
    expect(greetingOf(13)).toBe('中午好');
    expect(greetingOf(14)).toBe('下午好');
    expect(greetingOf(17)).toBe('下午好');
    expect(greetingOf(18)).toBe('晚上好');
    expect(greetingOf(22)).toBe('晚上好');
    expect(greetingOf(23)).toBe('夜深了');
    expect(greetingOf(0)).toBe('夜深了');
    expect(greetingOf(4)).toBe('夜深了');
  });
  it('非法输入不抛（负数/越界）', () => {
    expect(greetingOf(-1)).toBe('夜深了');
    expect(greetingOf(24)).toBe('夜深了');
  });
});

function mount() {
  return render(
    <AntApp>
      <Welcome onCreated={vi.fn()} onAdvanced={() => {}} />
    </AntApp>,
  );
}

describe('Welcome starter 卡（LoopForge 首页卡语言）', () => {
  beforeEach(() => {
    createSessionMock.mockReset();
    prefsMock.mockClear();
    expertsMock.mockClear();
    useAuthStore.setState({ role: 'user', identity: 'alice' });
  });
  afterEach(() => cleanup());

  it('渲染四张 starter 卡与「可以这样开始」区', () => {
    const { container, getByText } = mount();
    expect(container.querySelectorAll('.home-starter').length).toBe(4);
    expect(container.querySelector('[aria-label="可以这样开始"]')).toBeTruthy();
    expect(getByText('排查线上故障')).toBeTruthy();
  });

  it('点击 starter 卡即以样例描述直发建会话（默认策略 confirm）', async () => {
    createSessionMock.mockResolvedValue({ session_id: 's9' });
    const onCreated = vi.fn();
    const { container } = render(
      <AntApp>
        <Welcome onCreated={onCreated} onAdvanced={() => {}} />
      </AntApp>,
    );
    await waitFor(() => expect(prefsMock).toHaveBeenCalled());
    fireEvent.click(container.querySelectorAll('.home-starter')[0]);
    await waitFor(() =>
      expect(createSessionMock).toHaveBeenCalledWith('web-01 负载飙到 8，接口大量超时，帮忙排查', '', '', undefined, 'confirm'),
    );
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('s9'));
  });

  it('个人偏好策略作为新会话缺省', async () => {
    prefsMock.mockResolvedValue({ custom_rules: '', thinking: '', policy_mode: 'plan' });
    createSessionMock.mockResolvedValue({ session_id: 's10' });
    const { container } = mount();
    await waitFor(() => expect(prefsMock).toHaveBeenCalled());
    fireEvent.click(container.querySelectorAll('.home-starter')[1]);
    await waitFor(() =>
      expect(createSessionMock).toHaveBeenCalledWith('变更前巡检，检查系统健康状态并输出风险清单', '', '', undefined, 'plan'),
    );
  });

  it('创建进行中重复点击不重复发起', async () => {
    let release!: (v: { session_id: string }) => void;
    createSessionMock.mockReturnValue(
      new Promise<{ session_id: string }>((r) => {
        release = r;
      }),
    );
    const { container } = mount();
    const items = container.querySelectorAll('.home-starter');
    fireEvent.click(items[1]);
    fireEvent.click(items[2]);
    await waitFor(() => expect(createSessionMock).toHaveBeenCalledTimes(1));
    release({ session_id: 's1' });
  });
});