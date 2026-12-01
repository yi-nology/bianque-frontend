// listSessions keyset 分页 query 装配测试（批B3）：
// B1/B2 后端把 GET /sessions 换成 keyset 信封 {items, next_cursor}，query 增
// cursor/limit/team。组件与 store 测试把 api 模块整体 mock 掉了，URL 装配只能在这层实证。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listSessions } from './sessions';

function stubFetch(data: unknown = { items: [], next_cursor: '' }) {
  // 每次调用新建 Response：body 只能消费一次，复用实例会让第二次 json() 落进
  // request() 的解析兜底（code=200）而误抛 ApiError，与被测行为无关。
  const fn = vi.fn().mockImplementation(
    () =>
      new Response(JSON.stringify({ code: 0, data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('listSessions keyset 分页 query 装配（批B3）', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('无参首页：裸路径，不挂空 query（服务端缺省 limit=50）', async () => {
    const f = stubFetch();
    await listSessions();
    expect(f.mock.calls[0][0]).toBe('/api/v1/sessions');
  });

  it('team 参数透传（团队切片服务端收口，B2 下沉 SQL）：进 query 且编码', async () => {
    const f = stubFetch();
    await listSessions({ team: 'platform ops' });
    // 断言语义（解码后=原值）而非编码细节：URLSearchParams 空格走 `+`（form 编码），
    // 与 encodeURIComponent 的 %20 服务端解码等价。
    const url = new URL(f.mock.calls[0][0] as string, 'http://x');
    expect(url.pathname).toBe('/api/v1/sessions');
    expect(url.searchParams.get('team')).toBe('platform ops');
  });

  it('续页：cursor 与 limit 都带上（keyset 游标原样透传不重组）', async () => {
    const f = stubFetch();
    await listSessions({ cursor: 'MTcwLjEuMS4x', limit: 50 });
    const url = new URL(f.mock.calls[0][0] as string, 'http://x');
    expect(url.pathname).toBe('/api/v1/sessions');
    expect(url.searchParams.get('cursor')).toBe('MTcwLjEuMS4x');
    expect(url.searchParams.get('limit')).toBe('50');
  });

  it('cursor/limit/team 齐发：三键同现，空键不产出（Go 零值=省略该键）', async () => {
    const f = stubFetch();
    await listSessions({ cursor: 'c1', limit: 100, team: 'ops' });
    const url = new URL(f.mock.calls[0][0] as string, 'http://x');
    expect(url.searchParams.get('cursor')).toBe('c1');
    expect(url.searchParams.get('limit')).toBe('100');
    expect(url.searchParams.get('team')).toBe('ops');
    await listSessions({ team: 'ops' });
    const url2 = new URL(f.mock.calls[1][0] as string, 'http://x');
    expect(url2.searchParams.get('cursor')).toBeNull();
    expect(url2.searchParams.get('limit')).toBeNull();
  });

  it('响应按 typed ListSessionsView 原样透出（{items, next_cursor} 信封）', async () => {
    const items = [{ session_id: 's1', case_id: 'c1', status: 'succeeded', title: 't', prompt_tokens: 0, completion_tokens: 0, llm_calls: 0, cost_usd: 0, host: '', updated_at: '', cluster: '', target_pending: false }];
    stubFetch({ items, next_cursor: 'cur-9' });
    await expect(listSessions()).resolves.toEqual({ items, next_cursor: 'cur-9' });
  });
});
