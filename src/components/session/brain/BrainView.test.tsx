// BrainView 组件冒烟（M2b 拆分锁行为）：空态/脑图结构/九区标签/点区出详情卡。
// 投影层已有 golden 单测（brain.test.ts）；本文件只锁渲染与交互接线，避免拆分漂移。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../../api/brain', () => ({
  getBaselines: vi.fn().mockResolvedValue([]),
  saveBaseline: vi.fn().mockResolvedValue(0),
  getNarrative: vi.fn().mockResolvedValue({ narrative: '' }),
  compareSessions: vi.fn().mockResolvedValue({ sessions: [] }),
}));

import { BrainView } from '../BrainView';
import { useSessionStore } from '../../../store/sessionStore';

const ev = (id: number, type: string, over: Record<string, unknown> = {}) => ({
  id,
  type,
  level: 'info',
  session_id: 's1',
  occurred_at: '2026-12-02T10:00:00Z',
  ...over,
});

const seed = (events: ReturnType<typeof ev>[]) => {
  useSessionStore.setState({
    events: events as never,
    steps: [],
    eventsDropped: 0,
    session: { session_id: 's1', status: 'running', title: '磁盘告警', cluster: '', host: 'h1' } as never,
  });
};

beforeEach(() => {
  useSessionStore.setState({ events: [], steps: [], eventsDropped: 0, session: null });
});

afterEach(() => cleanup());

describe('BrainView（M2b 拆分锁）', () => {
  it('零事件：空态话术（不画空脑图）', () => {
    render(<BrainView />);
    expect(screen.getByText('暂无事件——会话跑起来脑区才会亮')).toBeTruthy();
  });

  it('有事件：脑图/图例/九区标签齐出，点区开详情卡', async () => {
    seed([ev(1, 'session_created'), ev(2, 'user_input', { payload: { text: '磁盘满了' } }), ev(3, 'approval_requested', { payload: { approval_id: 'a1' } })]);
    render(<BrainView />);
    const svg = screen.getByRole('img', { name: /诊断大脑脑图/ });
    expect(svg.querySelectorAll('[data-region]')).toHaveLength(9);
    expect(screen.getByText('输入感知')).toBeTruthy();
    expect(svg.textContent).toContain('丘脑·意图路由'); // 标签与 <title> 双处，取容器文本
    fireEvent.click(svg.querySelector('[data-region="thalamus"]') as Element);
    await waitFor(() => expect(screen.getByText('窗内 1 条', { exact: false })).toBeTruthy());
    // 详情卡统计行（类型分布）与跳转图标区在
    expect(document.querySelector('.brain-item')).not.toBeNull();
  });

  it('未分区事件徽标：盲区类型显形，点开面板互斥切换', async () => {
    seed([ev(1, 'session_created'), ev(2, 'no_such_event_type')]);
    render(<BrainView />);
    const badge = screen.getByText(/未分区 1 条/);
    fireEvent.click(badge);
    await waitFor(() => expect(screen.getByText('未分区事件')).toBeTruthy());
    expect(document.querySelector('.brain-item')).not.toBeNull();
  });
});