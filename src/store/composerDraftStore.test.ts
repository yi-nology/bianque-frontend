// 输入条草稿单源用例（M2b）：seq 递增语义（同文本连点也能触发 Composer effect）、
// 来源标注（quick/interrupt）、consume 清空。纯 store，零组件依赖。
import { beforeEach, describe, expect, it } from 'vitest';
import { useComposerDraftStore } from './composerDraftStore';

beforeEach(() => {
  useComposerDraftStore.setState({ draft: '', seq: 0, source: null });
});

describe('composerDraftStore', () => {
  it('setDraft：写入文本 + seq 自增（同文本两次也能触发消费侧 effect）', () => {
    const s = useComposerDraftStore.getState();
    s.setDraft('同样的回答');
    const first = useComposerDraftStore.getState();
    expect(first.draft).toBe('同样的回答');
    expect(first.seq).toBe(1);
    expect(first.source).toBe('quick'); // 缺省来源=时间线快捷应答
    useComposerDraftStore.getState().setDraft('同样的回答');
    expect(useComposerDraftStore.getState().seq).toBe(2);
  });

  it('来源标注：interrupt=中断回填出处，原样透出', () => {
    useComposerDraftStore.getState().setDraft('回填的输入', 'interrupt');
    expect(useComposerDraftStore.getState().source).toBe('interrupt');
  });

  it('consume：只清文本，不动 seq（消费后同文本再预填仍可触发）', () => {
    useComposerDraftStore.getState().setDraft('x');
    useComposerDraftStore.getState().consume();
    const s = useComposerDraftStore.getState();
    expect(s.draft).toBe('');
    expect(s.seq).toBe(1);
    s.setDraft('x');
    expect(useComposerDraftStore.getState().seq).toBe(2);
  });
});