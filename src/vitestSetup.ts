// 全局测试桩（批六五五挂 setupFiles）：
// ① ResizeObserver——antd 6 底层 @rc-component/resize-observer 在组件挂载时**无条件**
//   调用（antd 5 同组件懒触发/有兜底，6 收紧），jsdom 无此 API ⇒ 全量 114 红共根。
//   桩=no-op observe/unobserve/disconnect（测试断言不量尺寸，桩语义足够）。
//   局部用例（TableScrollHint/TerminalTab）有自带精细桩——globalThis 已定义时
//   不覆盖（defineProperty 只在缺失时落）。
// ② matchMedia——antd 6 Grid/布局组件 responsive 断言语义依赖；此前各测试文件
//   自写桩的语义保持（本桩只在缺失时落，后加载的局部桩不受影响）。
if (typeof globalThis.ResizeObserver === 'undefined') {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
}
if (typeof window !== 'undefined' && typeof window.matchMedia === 'undefined') {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false;
    },
  })) as unknown as typeof window.matchMedia;
}
