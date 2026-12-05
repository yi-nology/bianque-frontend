// Composer 键盘决策单源（批H3）：原 onKeyDown 内联判序整体迁出——@/斜杠候选导航、
// Esc 中断快捷键、↑/↓ 历史翻查三组语义按原序判定（候选面板 > Esc > 历史），返回
// 可执行 action 由组件落地（preventDefault/stopPropagation 与 setState 留在组件）。
// 纯函数：无 DOM、无 hook，判序可单测钉死；行为与原内联分支逐条等价。
export interface ComposerKeyState {
  atActive: boolean; // @ 词首触发中（无论面板是否已出）
  atOpen: boolean; // @ 候选面板打开
  atLoading: boolean; // @ 数据 ensure 在途（未加载窗口守卫）
  atLen: number;
  atCur: number;
  slashOpen: boolean;
  slashLen: number;
  slashCur: number;
  running: boolean;
  value: string;
  histIdx: number; // -1=未在翻查
  histLen: number;
}

export type ComposerKeyAction =
  | { type: 'at-move'; index: number }
  | { type: 'at-pick' }
  | { type: 'close-at' }
  | { type: 'at-loading-guard' }
  | { type: 'slash-move'; index: number }
  | { type: 'slash-exec' }
  | { type: 'close-slash' }
  | { type: 'esc-stop' }
  | { type: 'hist'; index: number };

const clamp = (i: number, len: number) => Math.max(0, Math.min(i, len - 1));

export function resolveComposerKey(key: string, s: ComposerKeyState): ComposerKeyAction | null {
  // 未加载窗口守卫（批D2 fix M-1）：@ 活跃但数据仍在路上时 Enter 不把字面 @query
  // 当消息直发——加载完成（面板开出或确认无候选）即恢复既有语义。
  if (s.atActive && !s.atOpen && s.atLoading && key === 'Enter') {
    return { type: 'at-loading-guard' };
  }
  if (s.atOpen) {
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      return { type: 'at-move', index: clamp(s.atCur + (key === 'ArrowDown' ? 1 : -1), s.atLen) };
    }
    if (key === 'Enter') return { type: 'at-pick' };
    if (key === 'Escape') return { type: 'close-at' };
  }
  if (s.slashOpen) {
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      return { type: 'slash-move', index: clamp(s.slashCur + (key === 'ArrowDown' ? 1 : -1), s.slashLen) };
    }
    if (key === 'Enter') return { type: 'slash-exec' };
    if (key === 'Escape') return { type: 'close-slash' };
  }
  // 中断快捷键（批次六百三十九，ZCode escapeStop 对标）：运行中 + 输入为空 +
  // 无候选面板（上方分支已吃掉各自 Esc）⇒ Esc=停止当前编排；有字时 Esc 的常见
  // 意图是收起/放弃而非停轮——误停代价大，宁窄勿吞。翻查态让位。
  if (key === 'Escape') {
    return s.running && !s.value.trim() && s.histIdx === -1 ? { type: 'esc-stop' } : null;
  }
  // 输入历史 ↑/↓ 翻查（批三百）：候选弹层打开时让位；非空输入不启动翻查。
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return null;
  if (s.slashOpen || s.atOpen) return null;
  if (s.histLen === 0) return null;
  if (s.histIdx === -1) {
    if (key !== 'ArrowUp' || s.value !== '') return null;
    return { type: 'hist', index: s.histLen - 1 };
  }
  if (key === 'ArrowUp') return { type: 'hist', index: Math.max(0, s.histIdx - 1) };
  const next = s.histIdx + 1;
  return { type: 'hist', index: next >= s.histLen ? -1 : next };
}