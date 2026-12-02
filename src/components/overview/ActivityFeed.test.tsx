// ActivityFeed 对等用例（M2b 清单 §4 ActivityFeed）：行渲染 + 点击直达会话 + 空态引导。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ActivityFeed } from './ActivityFeed';
import type { ActivityItemView } from '../../types/api/overview';

afterEach(cleanup);

const item = (over: Partial<ActivityItemView> = {}): ActivityItemView => ({
  id: 101,
  session_id: 'sess-a',
  type: 'session_started',
  level: 'info',
  title: '磁盘水位异常',
  creator: 'alice',
  created_at: new Date().toISOString(),
  ...over,
});

describe('ActivityFeed（M2b 对等）', () => {
  it('事件行渲染；有会话的点行直达会话，无会话的行点击不跳', () => {
    const onOpen = vi.fn();
    render(
      <ActivityFeed
        items={[item(), item({ id: 102, session_id: '', title: '无会话事件' })]}
        connected
        onOpen={onOpen}
      />,
    );
    expect(screen.getByText('磁盘水位异常')).toBeTruthy();
    fireEvent.click(screen.getByText('磁盘水位异常'));
    expect(onOpen).toHaveBeenCalledWith('sess-a');
    fireEvent.click(screen.getByText('无会话事件'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('空列表给引导文案（不是裸空白）', () => {
    render(<ActivityFeed items={[]} connected={false} onOpen={() => {}} />);
    expect(screen.getByText(/暂无活动/)).toBeTruthy();
  });
});