// 输入条草稿（跨组件注入）：时间线卡片的快捷应答（澄清选项）把回答文本送进底部输入条。
// 只做「预填」不做自动发送——确认权在用户，与 automationDraftStore 同一心智。
// 批E2 起携带来源标注（source）：'quick'=时间线快捷应答/编辑重发（既有缺省），
// 'interrupt'=取消/失败终态的末次输入回填（sessionStore.backfillOnInterrupt）。
// 标注是预填的出处事实，Composer 既有 seq effect 消费不看它（零改动即生效）。
import { create } from 'zustand';

export type ComposerDraftSource = 'quick' | 'interrupt';

interface ComposerDraftState {
  draft: string;
  seq: number; // 递增序号：同文本连续两次点击也能触发 Composer 侧 effect
  source: ComposerDraftSource | null; // 最近一次预填来源（null=尚无预填）
  setDraft: (text: string, source?: ComposerDraftSource) => void;
  consume: () => void;
}

export const useComposerDraftStore = create<ComposerDraftState>((set) => ({
  draft: '',
  seq: 0,
  source: null,
  setDraft: (text, source = 'quick') => set((s) => ({ draft: text, seq: s.seq + 1, source })),
  consume: () => set({ draft: '' }),
}));
