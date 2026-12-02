// ShareButton/useSessionShare 对等用例（M2b 清单 §1 分享）：取建活跃链接（复用 token）→
// 弹窗展示完整分享 URL → 撤销后旧链接失效提示。API 全 mock，不真打后端。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';

vi.mock('../../api/sessions', async (orig) => ({
  ...(await orig<typeof import('../../api/sessions')>()),
  createSessionShare: vi.fn(async () => ({ token: 'tok-123' })),
  revokeSessionShare: vi.fn(async () => ({})),
}));

import { createSessionShare, revokeSessionShare } from '../../api/sessions';
import { useSessionShare } from './ShareButton';

// 消费面真相：ShareButton 组件导出当前无人引用的裸钮（弹窗不随钮渲染）；
// 真实链路是 SessionHeader 用 useSessionShare 拿 {openShare, modal} 并把 modal 挂头部根节点。
// 对等用例因此走 hook 装配器，覆盖真实消费路径。
function ShareHarness() {
  const s = useSessionShare({ session_id: 'sess-1' } as never);
  return (
    <>
      <button type="button" onClick={s.openShare}>open-share</button>
      {s.modal}
    </>
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ShareButton（M2b 对等）', () => {
  it('点分享取建链接并展示 /console#/share/<token>；撤销后给出失效提示', async () => {
    render(
      <AntApp>
        <ShareHarness />
      </AntApp>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'open-share' }));
    await waitFor(() => expect(createSessionShare).toHaveBeenCalledWith('sess-1'));
    expect(await screen.findByText('只读分享')).toBeTruthy();
    const input = document.querySelector('.ant-modal input') as HTMLInputElement;
    expect(input.value).toContain('#/share/tok-123');

    // 撤销：先点触发钮，再点 Popconfirm 的「撤销」确认
    fireEvent.click(screen.getByRole('button', { name: /撤销分享/ }));
    // Popconfirm okText「撤销」（antd 两字中文按钮自动插空格，用锚定正则区分触发钮「撤销分享」）
    fireEvent.click(await screen.findByRole('button', { name: /^撤\s*销$/ }));
    await waitFor(() => expect(revokeSessionShare).toHaveBeenCalledWith('sess-1'));
    expect(await screen.findByText(/该分享已撤销/)).toBeTruthy();
  });
});