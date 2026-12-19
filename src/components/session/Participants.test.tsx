// Participants 单测（LoopForge 会话参与者对齐）：按 user_input.author 去重统计，
// 无作者隐藏；多人点击浮层列出全部发言人。
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { Participants, participantsOf } from './Participants';
import { useSessionStore } from '../../store/sessionStore';
import type { WireEvent } from '../../types/domain';

const ev = (type: string, payload: Record<string, unknown>): WireEvent =>
  ({ id: 1, type, level: 'info', session_id: 's1', occurred_at: '2026-12-19T00:00:00Z', payload }) as WireEvent;

afterEach(() => {
  cleanup();
  useSessionStore.setState({ events: [] } as never);
});

describe('participantsOf 纯函数', () => {
  it('仅 user_input 且 author 非空的发言人，保序去重', () => {
    const people = participantsOf([
      ev('user_input', { text: 'a', author: 'alice' }),
      ev('reasoning', { text: 'x', author: 'nobody' }),
      ev('user_input', { text: 'b', author: 'bob' }),
      ev('user_input', { text: 'c', author: 'alice' }),
      ev('user_input', { text: 'd' }),
      ev('user_input', { text: 'e', author: '  ' }),
    ]);
    expect(people).toEqual(['alice', 'bob']);
  });
});

describe('Participants 组件', () => {
  it('无作者事件 → 不渲染', () => {
    useSessionStore.setState({ events: [ev('user_input', { text: '旧事件' })] } as never);
    const { container } = render(<AntApp><Participants /></AntApp>);
    expect(container.querySelector('.session-people')).toBeNull();
  });

  it('多人发过言：展示前 3 头像 + 人数角标，点击浮层列出全部', () => {
    useSessionStore.setState({
      events: [
        ev('user_input', { text: '1', author: 'alice' }),
        ev('user_input', { text: '2', author: 'bob' }),
        ev('user_input', { text: '3', author: 'carol' }),
        ev('user_input', { text: '4', author: 'dave' }),
      ],
    } as never);
    render(<AntApp><Participants /></AntApp>);
    const trigger = screen.getByLabelText('4 人发过言：alice、bob、carol、dave');
    expect(trigger).toBeTruthy();
    expect(screen.getByText('+1')).toBeTruthy();
    fireEvent.click(trigger);
    expect(screen.getByText('4 人发过言')).toBeTruthy();
    expect(screen.getByText('dave')).toBeTruthy();
  });
});
