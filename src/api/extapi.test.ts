// @vitest-environment jsdom
// 外部接入面片段生成器（批次四百五十四）。
//
// # 为什么这个要单独钉
//
// 这个字符串是**接入方拿到、贴进自己页面**的东西 ⇒ 拼错一个斜杠就是
// 「复制过去挂不上」；而在开发机上它永远看起来是对的（同源相对路径），
// 单测/目视都拦不住。
//
// 三条判据：
//   ① **不能有双斜杠**（`/extapi//v1/...`）：服务端 Go mux 会触发路径清理 **301**
//      ⇒ 浏览器把 POST 降级成 GET ⇒ 建运行失败 ⇒ 症状是「气泡能开、消息发不出去」。
//   ② **data-api 不带尾斜杠**：挂件 readConfig 会去掉，但**给接入方复制的片段**
//      应当本身正确（少一层依赖上游兜底）。
//   ③ **script src 必须指向真实的挂件脚本路径**（`{base}/widget.js`）。
//
// probeExtApi 超时闸（批 G2 fix，评审 I-1）：此前 fetch 无超时——挂起的网络面
// =promise 永不 settle ⇒ 探活 loading 永挂，且该形态零测试覆盖（本文件只测片段
// 生成）⇒ 永挂漏网。现在钉三条：挂起→超时闸 reject 可读错误 / 网络失败→offline
// 确证未开 / 及时回包→online（闸不误伤）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extapiBase, extapiDemoUrl, extapiEmbedSnippet, probeExtApi, PROBE_TIMEOUT_MS } from './extapi';

describe('外部接入片段生成', () => {
  it('基址不带尾斜杠、演示页带尾斜杠', () => {
    expect(extapiBase().endsWith('/extapi')).toBe(true);
    expect(extapiBase().endsWith('/')).toBe(false);
    expect(extapiDemoUrl().endsWith('/extapi/')).toBe(true);
  });

  it('片段里没有任何双斜杠路径', () => {
    const s = extapiEmbedSnippet({ token: 'tok-1' });
    // 只看 URL 里的双斜杠（https:// 里的不算）
    expect(s.replace(/https?:\/\//g, '')).not.toContain('//');
  });

  it('script src 指向真实的挂件脚本路径', () => {
    const s = extapiEmbedSnippet({ token: 'tok-1' });
    expect(s).toContain(`src="${extapiBase()}/widget.js"`);
    expect(s).toContain(`data-api="${extapiBase()}"`);
    expect(s).toContain('data-token="tok-1"');
  });

  it('未给 token 时用占位符；给了工作流才带 data-workflow', () => {
    expect(extapiEmbedSnippet()).toContain('data-token="YOUR_TOKEN"');
    expect(extapiEmbedSnippet()).not.toContain('data-workflow');
    expect(extapiEmbedSnippet({ workflow: 'workflow/custom/x' })).toContain(
      'data-workflow="workflow/custom/x"',
    );
  });
});

// 挂起形态的 fetch 桩：promise 不 settle，但**尊重 abort 信号**（真 fetch 语义：
// signal 中止即 reject AbortError）——只 mock 一个永不 settle 的 promise 连超时闸
// 都救不了（abort 打不进不读 signal 的假 fetch）。
function hangFetch(): typeof fetch {
  return ((_url: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const err = new Error('This operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    })) as unknown as typeof fetch;
}

describe('probeExtApi 超时闸（批 G2 fix）', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('fetch 挂起 → 超时闸 reject 可读超时错误（不再永挂）', async () => {
    vi.stubGlobal('fetch', hangFetch());
    vi.useFakeTimers();
    const pending = probeExtApi();
    const assertion = expect(pending).rejects.toThrow(`探活超时（${PROBE_TIMEOUT_MS / 1000}s 无响应）`);
    await vi.advanceTimersByTimeAsync(PROBE_TIMEOUT_MS);
    await assertion;
  });

  it('网络失败（fetch reject 非超时）→ offline 确证未开（语义不与超时混淆）', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ERR_CONNECTION_REFUSED')));
    await expect(probeExtApi()).resolves.toEqual({ state: 'offline', reason: 'ERR_CONNECTION_REFUSED' });
  });

  it('及时回包 200 → online（超时闸不误伤，计时器随 finally 清除）', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 200 }));
    const pending = probeExtApi();
    expect(vi.getTimerCount()).toBe(1); // 闸计时器在位
    await vi.advanceTimersByTimeAsync(0); // 冲微任务：fetch resolve → return → finally 清计时器
    await expect(pending).resolves.toMatchObject({ state: 'online' });
    expect(vi.getTimerCount()).toBe(0); // 闸已清，无残留计时任务
  });
});
