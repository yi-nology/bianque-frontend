// Composer 输入草稿的 localStorage 面（批次二百五十四落库，批E2 抽出单源）：
// 键格式与读写收口在这一处——写入方 Composer（敲入/切换/卸载落盘），读取方除 Composer
// 外还有 sessionStore 的中断回填（批E2 只读判「输入框是否已有非空草稿」，不覆盖）。
// 此前 readDraft/writeDraft 是 Composer.tsx 模块私有函数：store 侧要用同一键格式就得
// 复制字面量或反向 import 组件（store⇄组件环，Composer 本就 import sessionStore）——
// 抽到 utils 是纯搬运（函数体逐字未动），行为零变化。
const DRAFT_KEY = (sid: string) => `bq-composer-draft:${sid}`;

export function readDraft(sid?: string): string {
  if (!sid) return '';
  try {
    return localStorage.getItem(DRAFT_KEY(sid)) ?? '';
  } catch {
    return ''; // 隐私模式等 localStorage 不可用：功能降级不炸输入台
  }
}
export function writeDraft(sid: string | undefined, text: string): void {
  if (!sid) return;
  try {
    if (text) localStorage.setItem(DRAFT_KEY(sid), text);
    else localStorage.removeItem(DRAFT_KEY(sid));
  } catch { /* 同上，静默降级 */ }
}
