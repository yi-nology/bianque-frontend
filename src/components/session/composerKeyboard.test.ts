// 键盘导航纯逻辑单测（批H3）：Composer onKeyDown 的决策面从组件闭包中抽出，
// 面板导航/中断快捷键/历史翻查三组语义逐条钉住。组件侧只执行 action，不再自行判序。
import { describe, expect, it } from 'vitest';
import { resolveComposerKey, type ComposerKeyState } from './composerKeyboard';

const base: ComposerKeyState = {
  atActive: false,
  atOpen: false,
  atLoading: false,
  atLen: 0,
  atCur: 0,
  slashOpen: false,
  slashLen: 0,
  slashCur: 0,
  running: false,
  value: '',
  histIdx: -1,
  histLen: 0,
};

function st(patch: Partial<ComposerKeyState>): ComposerKeyState {
  return { ...base, ...patch };
}

describe('resolveComposerKey —— @ 候选面板', () => {
  it('面板打开时 ↓ 下移并在末项夹住，↑ 上移并在首项夹住', () => {
    expect(resolveComposerKey('ArrowDown', st({ atActive: true, atOpen: true, atLen: 3, atCur: 0 }))).toEqual({
      type: 'at-move',
      index: 1,
    });
    expect(resolveComposerKey('ArrowDown', st({ atActive: true, atOpen: true, atLen: 3, atCur: 2 }))).toEqual({
      type: 'at-move',
      index: 2,
    });
    expect(resolveComposerKey('ArrowUp', st({ atActive: true, atOpen: true, atLen: 3, atCur: 0 }))).toEqual({
      type: 'at-move',
      index: 0,
    });
    expect(resolveComposerKey('ArrowUp', st({ atActive: true, atOpen: true, atLen: 3, atCur: 2 }))).toEqual({
      type: 'at-move',
      index: 1,
    });
  });

  it('Enter=选中当前候选，Escape=收起面板', () => {
    expect(resolveComposerKey('Enter', st({ atActive: true, atOpen: true, atLen: 3, atCur: 1 }))).toEqual({
      type: 'at-pick',
    });
    expect(resolveComposerKey('Escape', st({ atActive: true, atOpen: true, atLen: 3 }))).toEqual({
      type: 'close-at',
    });
  });

  it('加载窗口（@ 活跃、面板未出、ensure 在途）Enter 拦成 guard，不直发字面 @query', () => {
    expect(
      resolveComposerKey('Enter', st({ atActive: true, atOpen: false, atLoading: true, atLen: 0 })),
    ).toEqual({ type: 'at-loading-guard' });
  });

  it('加载完成且无候选时 Enter 不再拦（恢复普通发送）', () => {
    expect(
      resolveComposerKey('Enter', st({ atActive: true, atOpen: false, atLoading: false })),
    ).toBeNull();
  });
});

describe('resolveComposerKey —— 斜杠命令面板', () => {
  it('↓/↑ 移动高亮并夹界，Enter=执行当前项，Escape=收起面板', () => {
    expect(resolveComposerKey('ArrowDown', st({ slashOpen: true, slashLen: 2, slashCur: 0 }))).toEqual({
      type: 'slash-move',
      index: 1,
    });
    expect(resolveComposerKey('ArrowDown', st({ slashOpen: true, slashLen: 2, slashCur: 1 }))).toEqual({
      type: 'slash-move',
      index: 1,
    });
    expect(resolveComposerKey('ArrowUp', st({ slashOpen: true, slashLen: 2, slashCur: 1 }))).toEqual({
      type: 'slash-move',
      index: 0,
    });
    expect(resolveComposerKey('Enter', st({ slashOpen: true, slashLen: 2, slashCur: 1 }))).toEqual({
      type: 'slash-exec',
    });
    expect(resolveComposerKey('Escape', st({ slashOpen: true, slashLen: 2 }))).toEqual({
      type: 'close-slash',
    });
  });
});

describe('resolveComposerKey —— Esc 中断快捷键', () => {
  it('运行中+输入空+未翻查 ⇒ 停止编排', () => {
    expect(resolveComposerKey('Escape', st({ running: true, value: '', histIdx: -1 }))).toEqual({
      type: 'esc-stop',
    });
  });

  it('输入非空不停止（误停守卫）', () => {
    expect(resolveComposerKey('Escape', st({ running: true, value: '补充信息' }))).toBeNull();
  });

  it('翻查态 Esc 不停止', () => {
    expect(resolveComposerKey('Escape', st({ running: true, value: '', histIdx: 0, histLen: 3 }))).toBeNull();
  });

  it('非运行态 Esc 不停止', () => {
    expect(resolveComposerKey('Escape', st({ running: false, value: '' }))).toBeNull();
  });
});

describe('resolveComposerKey —— 输入历史翻查', () => {
  it('空输入 ↑ 从最近一条开始翻查', () => {
    expect(resolveComposerKey('ArrowUp', st({ value: '', histIdx: -1, histLen: 3 }))).toEqual({
      type: 'hist',
      index: 2,
    });
  });

  it('非空输入 ↑ 不启动翻查（编辑中的草稿不被顶掉）', () => {
    expect(resolveComposerKey('ArrowUp', st({ value: 'draft', histIdx: -1, histLen: 3 }))).toBeNull();
  });

  it('未在翻查时 ↓ 无动作', () => {
    expect(resolveComposerKey('ArrowDown', st({ value: '', histIdx: -1, histLen: 3 }))).toBeNull();
  });

  it('翻查中 ↑ 更早并夹在首条，↓ 前翻，过最新一档退出回空', () => {
    expect(resolveComposerKey('ArrowUp', st({ histIdx: 2, histLen: 3 }))).toEqual({ type: 'hist', index: 1 });
    expect(resolveComposerKey('ArrowUp', st({ histIdx: 0, histLen: 3 }))).toEqual({ type: 'hist', index: 0 });
    expect(resolveComposerKey('ArrowDown', st({ histIdx: 1, histLen: 3 }))).toEqual({ type: 'hist', index: 2 });
    expect(resolveComposerKey('ArrowDown', st({ histIdx: 2, histLen: 3 }))).toEqual({ type: 'hist', index: -1 });
  });

  it('历史为空时上下键无动作', () => {
    expect(resolveComposerKey('ArrowUp', st({ value: '', histLen: 0 }))).toBeNull();
  });
});

describe('resolveComposerKey —— 无关按键', () => {
  it('普通字符与面板未开时的方向键外按键不拦', () => {
    expect(resolveComposerKey('a', st({ value: 'x' }))).toBeNull();
    expect(resolveComposerKey('Backspace', st({ value: 'x' }))).toBeNull();
  });
});