// 构建版本（部署仓 release workflow 在构建期注入）：
//   VITE_APP_VERSION = 部署仓 versions.env 的 BIANQUE_VERSION（与镜像 tag 同源）
//   VITE_APP_BUILD   = 前端源码提交 SHA（排查「这个页面对应哪个提交」）
//
// 为什么不读 package.json version：源仓的 version 是脚手架遗留（0.1.0），
// 真实发布版本由部署仓统一钉定 —— 页面若显示 package.json 版本，等于说谎。
// 本地 dev/vitest 没有注入 ⇒ 显式回落 'dev'，而不是空串（空白最容易被误读成「没版本」）。
export const APP_VERSION = String(import.meta.env.VITE_APP_VERSION ?? '').trim() || 'dev';
export const APP_BUILD = String(import.meta.env.VITE_APP_BUILD ?? '').trim();

/** 侧栏展示用的版本标签：v0.2.5 / vdev。 */
export function versionLabel(): string {
  return `v${APP_VERSION}`;
}

/** 构建提交短号（无注入时 dev），用于 tooltip 追溯。 */
export function buildLabel(): string {
  return APP_BUILD ? APP_BUILD.slice(0, 7) : 'dev';
}
