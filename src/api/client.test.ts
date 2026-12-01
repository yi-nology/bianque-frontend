// @vitest-environment jsdom
// request() 的 401 分流回归（2026-09-22 生产首日实弹）：
// 1) 业务端点 401 → 全局登录框回调 + 通用文案（未登录或登录已过期）；
// 2) /api/v1/auth/* 自身的 401 → 原样信封（用户名或密码错误），不触发全局回调
//    ——登录框里输错密码必须看到表单内联的真实原因，而不是被劫持的 dev 话术。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  errMsgUser,
  isErrorCode,
  post,
  postForm,
  setToken,
  TOKEN_CHANGED_EVENT,
  setUnauthorizedHandler,
} from './client';

function mockFetchOnce(status: number, body: unknown) {
  const fn = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('request 401 分流', () => {
  beforeEach(() => {
    localStorage.removeItem('bianque_token');
    localStorage.setItem('bianque_client_id', 'test-cid');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('业务端点 401 → 触发全局回调 + 通用文案', async () => {
    mockFetchOnce(401, { code: 401, message: 'x' });
    const spy = vi.fn();
    setUnauthorizedHandler(spy);
    await expect(post('/api/v1/sessions', {})).rejects.toMatchObject({
      status: 401,
      message: '未登录或登录已过期，请重新登录',
    });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('登录接口 401 → 保留服务端原因（用户名或密码错误），不触发全局回调', async () => {
    mockFetchOnce(401, { code: 401, message: '用户名或密码错误' });
    const spy = vi.fn();
    setUnauthorizedHandler(spy);
    await expect(post('/api/v1/auth/login', { username: 'a', password: 'b' })).rejects.toMatchObject({
      status: 401,
      message: '用户名或密码错误',
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it('登录接口 200 正常返回 token', async () => {
    mockFetchOnce(200, { code: 0, data: { token: 't', username: 'a', role: 'admin' } });
    await expect(post('/api/v1/auth/login', { username: 'a', password: 'b' })).resolves.toMatchObject({
      token: 't',
    });
  });

  it('登录竞态：发出时无 token、响应处理时已登录（迟到匿名 401）→ 抛错但不弹全局框', async () => {
    // 2026-09-25 生产实弹：登录成功的 set() 清了 anonEscaped 闩，登录前在途请求的
    // 迟到 401 随即把刚关上的登录框又拉起且永不关闭。
    const fn = vi.fn().mockImplementation(async () => {
      localStorage.setItem('bianque_token', 'fresh'); // 响应回来前登录已生效
      return new Response(JSON.stringify({ code: 401, message: 'x' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fn);
    const spy = vi.fn();
    setUnauthorizedHandler(spy);
    await expect(post('/api/v1/sessions', {})).rejects.toMatchObject({ status: 401 });
    expect(spy).not.toHaveBeenCalled();
  });

  it('真实过期：发出时带 token 仍 401 → 照常弹全局框', async () => {
    localStorage.setItem('bianque_token', 'expired');
    mockFetchOnce(401, { code: 401, message: 'x' });
    const spy = vi.fn();
    setUnauthorizedHandler(spy);
    await expect(post('/api/v1/sessions', {})).rejects.toMatchObject({ status: 401 });
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

// post 自定义超时（批次一百八十二实弹）：NL 生成走真 LLM 实测 10~54s，10s 全站缺省
// 到点弃单（openresty 499 三连：服务端 200 被整份丢弃）——长耗时端点放宽到 120s。
describe('token 变更广播（批次二百追加一）', () => {
  it('setToken 实际变更时派发 TOKEN_CHANGED_EVENT，等值/清空同值不派发', () => {
    localStorage.removeItem('bianque_token');
    let fired = 0;
    const on = (): void => { fired += 1; };
    window.addEventListener(TOKEN_CHANGED_EVENT, on);
    try {
      setToken('tok-a');           // '' → 'tok-a'：派发
      setToken('tok-a');           // 等值：不派发
      setToken('tok-b');           // 变更：派发
      setToken('tok-b');           // 等值：不派发
      expect(fired).toBe(2);
    } finally {
      window.removeEventListener(TOKEN_CHANGED_EVENT, on);
      localStorage.removeItem('bianque_token');
    }
  });
});

describe('post 自定义超时', () => {
  // timeoutSignal 对 AbortSignal.timeout 走原生快路，假时钟管不住原生定时器——
  // 钉掉原生实现逼进手写 setTimeout 路径（两实现行为等价，测任一即可）。
  function stubNoNativeSignalTimeout() {
    const stub = Object.create(AbortSignal) as typeof AbortSignal;
    (stub as unknown as { timeout: undefined }).timeout = undefined;
    vi.stubGlobal('AbortSignal', stub);
  }

  // 挂起 fetch：只听 signal 的 abort，到点才 reject——用假时钟精确控窗。
  function hangFetch() {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
        return new Promise((_res, rej) => {
          init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
        });
      }),
    );
  }

  beforeEach(stubNoNativeSignalTimeout);
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('缺省 10s 到点仍断（其余端点保护不弱化）', async () => {
    vi.useFakeTimers();
    hangFetch();
    let rejected = false;
    const raw = post('/api/v1/sessions', {});
    raw.catch(() => {}); // 同步挂处理器：假时钟窗口内不产生 unhandled rejection 噪音
    const probe = raw.catch((e: unknown) => {
      rejected = true;
      return Promise.reject(e);
    });
    probe.catch(() => {});
    await vi.advanceTimersByTimeAsync(9_999);
    expect(rejected).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(raw).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('放宽 120s：10s 缺省窗口到点不断，120s 到点才断', async () => {
    vi.useFakeTimers();
    hangFetch();
    let rejected = false;
    const raw = post('/api/v1/chains/nl-draft', { text: 'x' }, 120_000);
    raw.catch(() => {}); // 同步挂处理器：假时钟窗口内不产生 unhandled rejection 噪音
    const probe = raw.catch((e: unknown) => {
      rejected = true;
      return Promise.reject(e);
    });
    probe.catch(() => {});
    await vi.advanceTimersByTimeAsync(30_000); // 远超旧 10s 窗口：LLM 慢响应不再被弃单
    expect(rejected).toBe(false);
    await vi.advanceTimersByTimeAsync(90_000);
    await expect(raw).rejects.toMatchObject({ name: 'AbortError' });
  });
});

// ApiError 兜底口径（isAuthError 消费面）。
describe('ApiError', () => {
  it('status 字段保留 HTTP 码', () => {
    expect(new ApiError(401, 'x').status).toBe(401);
  });
});

// ── 批A4 契约现代化（后端 a33ffa63）：错误信封 {code, error_code, data, message, trace_id}
//    ——error_code 机器可读业务码 + data 结构化负载透传到 ApiError；CANCEL_ACCEPTED
//    是 code=0 成功信封（HTTP 200 非错误），request() 直接解包 data。──
describe('ApiError errorCode/data 解析（批A4）', () => {
  beforeEach(() => {
    localStorage.removeItem('bianque_token');
    localStorage.setItem('bianque_client_id', 'test-cid');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('request: 错误信封 error_code/data 透传到 ApiError', async () => {
    mockFetchOnce(409, {
      code: 409,
      error_code: 'APPROVAL_ALREADY_DECIDED',
      message: '审批已被裁决',
      data: { decided_by: 'op2' },
      trace_id: 't-1',
    });
    const e: unknown = await post('/api/v1/approvals/ap1/decide', {}).then(
      () => null,
      (err: unknown) => err,
    );
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).errorCode).toBe('APPROVAL_ALREADY_DECIDED');
    expect((e as ApiError).data).toMatchObject({ decided_by: 'op2' });
    expect((e as ApiError).status).toBe(409);
  });

  it('postForm: 错误信封 error_code/data 同口径透传', async () => {
    mockFetchOnce(422, {
      code: 422,
      error_code: 'REQ_INVALID',
      message: 'invalid field: goal',
      data: { field: 'goal' },
    });
    const e: unknown = await postForm('/api/v1/files', new FormData()).then(
      () => null,
      (err: unknown) => err,
    );
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).errorCode).toBe('REQ_INVALID');
    expect((e as ApiError).data).toMatchObject({ field: 'goal' });
  });

  it('CANCEL_ACCEPTED 是 code=0 成功信封：直接解包 data（受理分支不再是错误）', async () => {
    mockFetchOnce(200, {
      code: 0,
      error_code: 'CANCEL_ACCEPTED',
      message: 'accepted',
      data: { accepted: true },
    });
    await expect(post('/api/v1/sessions/s1/cancel', {})).resolves.toMatchObject({ accepted: true });
  });

  it('isErrorCode: 机器码相等判定为真，异码/非 ApiError/裸值为假', () => {
    const e = new ApiError(200, 'accepted', 'CANCEL_ACCEPTED', { accepted: true });
    expect(isErrorCode(e, 'CANCEL_ACCEPTED')).toBe(true);
    expect(isErrorCode(e, 'SESSION_NOT_FOUND')).toBe(false);
    expect(isErrorCode(new ApiError(409, 'x'), 'CANCEL_ACCEPTED')).toBe(false); // 未带机器码
    expect(isErrorCode(new Error('x'), 'CANCEL_ACCEPTED')).toBe(false);
    expect(isErrorCode(null, 'CANCEL_ACCEPTED')).toBe(false);
    expect(isErrorCode('CANCEL_ACCEPTED', 'CANCEL_ACCEPTED')).toBe(false);
  });
});

// ── 批A4：errMsgUser 按机器码映射——已知 error_code 在服务端 message 为英文黑话/空时
//    接管翻译；服务端已给可读中文时不覆盖（沿用批次四百七十哲学）。──
describe('errMsgUser 按码映射（批A4）', () => {
  it('已知机器码命中映射：中文提示打头，英文原文降级为括注（同 STATUS_HINTS 口径）', () => {
    const msg = errMsgUser(new ApiError(429, 'stream quota exceeded', 'STREAM_QUOTA_EXCEEDED'), 'x');
    expect(msg.startsWith('并发执行流已达配额上限')).toBe(true);
    expect(msg).toContain('（stream quota exceeded）'); // 原文保留作诊断（批四百七十惯例）
  });

  it('message 为空时机器码映射兜底（先于 fallback）', () => {
    expect(errMsgUser(new ApiError(403, '', 'APPROVAL_FORBIDDEN'), '操作失败')).toContain('无权');
  });

  it('服务端可读中文优先：机器码不覆盖具体原因', () => {
    expect(errMsgUser(new ApiError(409, '审批已被裁决', 'APPROVAL_ALREADY_DECIDED'), 'x')).toBe(
      '审批已被裁决',
    );
  });

  it('未知机器码不劫持：回退原 STATUS_HINTS/fallback 口径', () => {
    expect(errMsgUser(new ApiError(500, 'internal server error', 'SOMETHING_NEW'), '兜底')).toContain(
      '服务端内部错误',
    );
    expect(errMsgUser(new ApiError(400, '会话不存在', 'SESSION_NOT_FOUND'), 'x')).toBe('会话不存在');
  });
});
