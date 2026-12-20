// 审批紧急度纯函数（LoopForge 待我确认 Status Badge 对齐）：expires_at → 三档色。
import { describe, expect, it } from 'vitest';
import { expiryUrgency } from '../../utils/approvalUrgency';

describe('expiryUrgency', () => {
  const now = Date.now();
  const iso = (msFromNow: number) => new Date(now + msFromNow).toISOString();

  it('<15min → 红「即将过期」', () => {
    expect(expiryUrgency(iso(10 * 60_000))).toEqual({ label: '即将过期', color: 'red' });
  });

  it('15min~1h → 橙「1 小时内过期」', () => {
    expect(expiryUrgency(iso(30 * 60_000))).toEqual({ label: '1 小时内过期', color: 'orange' });
  });

  it('>1h → 正常（不出徽标）', () => {
    expect(expiryUrgency(iso(2 * 60 * 60_000))).toBeNull();
  });

  it('已过期 → null（不显示负数倒计时徽标）', () => {
    expect(expiryUrgency(iso(-60_000))).toBeNull();
  });

  it('空串 → null', () => {
    expect(expiryUrgency('')).toBeNull();
  });
});
