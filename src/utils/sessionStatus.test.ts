import { describe, expect, it } from 'vitest';
import { isTerminalStatus } from './sessionStatus';

describe('isTerminalStatus 终态判定单源（批次二百六十一）', () => {
  it('四终态为真', () => {
    for (const s of ['succeeded', 'failed', 'cancelled', 'timed_out']) {
      expect(isTerminalStatus(s)).toBe(true);
    }
  });

  it('活动态与挂起态为假', () => {
    for (const s of ['running', 'queued', 'pending_input', 'awaiting_approval', '']) {
      expect(isTerminalStatus(s)).toBe(false);
    }
    expect(isTerminalStatus(undefined)).toBe(false);
  });
});

// 待开轮判定（批673）：created 是骨架会话专用态——不是终态（可开轮）也不是
// running（不该渲染诊断活动条）。死锁回归钉：Fork 空输入骨架此前被渲染成
// 「正在诊断」+输入台锁「补充信息」模式（sess-1124-funza7atd 卡 35 分钟）。
import { isPendingStart } from './sessionStatus';
describe('isPendingStart 待开轮判定（批673）', () => {
  it('created 命中', () => expect(isPendingStart('created')).toBe(true));
  it('running/终态/undefined 不命中', () => {
    expect(isPendingStart('running')).toBe(false);
    for (const s of ['succeeded', 'failed', 'cancelled', 'timed_out']) {
      expect(isPendingStart(s)).toBe(false);
    }
    expect(isPendingStart(undefined)).toBe(false);
  });
});
