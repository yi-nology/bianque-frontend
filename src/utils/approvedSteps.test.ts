import { describe, expect, it } from 'vitest';
import { normalizeSubmittedSteps, parseApprovedSteps } from './approvedSteps';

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
