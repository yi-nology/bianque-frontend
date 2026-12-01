import { describe, expect, it } from 'vitest';
import { normalizeSubmittedSteps, parseApprovedSteps, stepsToSubmit } from './approvedSteps';

// 批C5（清偿批736）：approved_steps 单源解析/提交归一。
// ① parseApprovedSteps：wire 已决回显是 JSON 串（thrift 无透传类型），空=全量放行；
// ② normalizeSubmittedSteps：decide 提交侧「全选/全不选=全量放行」回落 undefined
//    （wire 缺省语义），仅部分子集才显式上报。
describe('parseApprovedSteps（已决回显解析）', () => {
  it('标准 JSON 串 "[1,3]" → [1,3]', () => {
    expect(parseApprovedSteps('[1,3]')).toEqual([1, 3]);
  });

  it('空串 → []（空=全量放行，无部分放行回显）', () => {
    expect(parseApprovedSteps('')).toEqual([]);
  });

  it('undefined → []', () => {
    expect(parseApprovedSteps(undefined)).toEqual([]);
  });

  it('"[]" → []', () => {
    expect(parseApprovedSteps('[]')).toEqual([]);
  });

  it('坏串（非 JSON / 裸数字串）→ [] 不抛异常', () => {
    expect(parseApprovedSteps('not json at all')).toEqual([]);
    expect(parseApprovedSteps('1,3')).toEqual([]);
    expect(parseApprovedSteps('[1,3')).toEqual([]);
  });

  it('非数组 JSON（对象/标量）→ []', () => {
    expect(parseApprovedSteps('{"steps":[1]}')).toEqual([]);
    expect(parseApprovedSteps('3')).toEqual([]);
    expect(parseApprovedSteps('null')).toEqual([]);
  });

  it('数组含非整数项（字符串/小数）被滤除', () => {
    expect(parseApprovedSteps('[1,"x",2.5,3]')).toEqual([1, 3]);
  });

  it('乱序重复项归一为升序唯一', () => {
    expect(parseApprovedSteps('[3,1,3,2]')).toEqual([1, 2, 3]);
  });
});

describe('normalizeSubmittedSteps（提交侧全选语义归一）', () => {
  it('部分子集 [1] / total 3 → [1]', () => {
    expect(normalizeSubmittedSteps([1], 3)).toEqual([1]);
  });

  it('全选 [1,2] / total 2 → undefined（全选等价全量，不显式上报）', () => {
    expect(normalizeSubmittedSteps([1, 2], 2)).toBeUndefined();
  });

  it('全不选 [] → undefined（未勾选=全量放行，现状语义零破坏）', () => {
    expect(normalizeSubmittedSteps([], 3)).toBeUndefined();
  });

  it('total ≤ 0 → undefined（无步骤可部分放行）', () => {
    expect(normalizeSubmittedSteps([1], 0)).toBeUndefined();
  });

  it('乱序输入归一为升序提交', () => {
    expect(normalizeSubmittedSteps([3, 1], 5)).toEqual([1, 3]);
  });

  it('重复项去重后仍按子集提交', () => {
    expect(normalizeSubmittedSteps([2, 2, 1], 4)).toEqual([1, 2]);
  });
});

describe('normalizeSubmittedSteps 域钳制（批C5 fix M-2）', () => {
  it('越界项（>total / <1 / 非整数）过滤后再判子集', () => {
    expect(normalizeSubmittedSteps([1, 9], 3)).toEqual([1]);
    expect(normalizeSubmittedSteps([0, 2], 3)).toEqual([2]);
    expect(normalizeSubmittedSteps([-1, 1, 3], 3)).toEqual([1, 3]);
    expect(normalizeSubmittedSteps([1.5, 2], 3)).toEqual([2]);
  });

  it('越界过滤后凑满全选 ⇒ undefined', () => {
    expect(normalizeSubmittedSteps([1, 2, 99], 2)).toBeUndefined();
  });
});

describe('stepsToSubmit（L4 双确认提交门控，批C5 fix I-1）', () => {
  const base = { selected: [1, 3], total: 3 };

  it('L4 首击（l4_first_at 缺席）不携带子集 ⇒ undefined（后端缺省=全量决定首击范围）', () => {
    expect(stepsToSubmit({ decision: 'approved', l4: true, l4FirstAt: undefined, ...base })).toBeUndefined();
  });

  it('L4 二击（l4_first_at 在场）携带归一子集 ⇒ [1,3]', () => {
    expect(
      stepsToSubmit({ decision: 'approved', l4: true, l4FirstAt: '2026-01-01T00:00:00Z', ...base }),
    ).toEqual([1, 3]);
  });

  it('L4 二击改选全选 ⇒ undefined（回落全量缺省；首击未落库 ⇒ 无旧子集残留缝隙）', () => {
    expect(
      stepsToSubmit({
        decision: 'approved',
        l4: true,
        l4FirstAt: '2026-01-01T00:00:00Z',
        selected: [1, 2, 3],
        total: 3,
      }),
    ).toBeUndefined();
  });

  it('L4 二击改选全不勾 ⇒ undefined（批737 同型缝隙覆盖）', () => {
    expect(
      stepsToSubmit({
        decision: 'approved',
        l4: true,
        l4FirstAt: '2026-01-01T00:00:00Z',
        selected: [],
        total: 3,
      }),
    ).toBeUndefined();
  });

  it('非 L4 单击即终局，照常携带归一结果', () => {
    expect(stepsToSubmit({ decision: 'approved', l4: false, l4FirstAt: undefined, ...base })).toEqual([1, 3]);
  });

  it('驳回永不携带子集', () => {
    expect(stepsToSubmit({ decision: 'rejected', l4: true, l4FirstAt: '2026-01-01T00:00:00Z', ...base })).toBeUndefined();
  });
});
