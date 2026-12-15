// workflowTab edit 深链（批610；LF 对齐轮定时任务独立成页）：#/schedules?edit=<id> 读/写/回读。
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { act, renderHook } from '@testing-library/react';
import { readWorkflowEditId, switchWorkflowEdit, useWorkflowEditId } from './workflowTab';

describe('workflowTab edit 深链', () => {
  beforeEach(() => {
    window.location.hash = '#/workflows';
  });

  it('readWorkflowEditId 解析 edit 参', () => {
    window.location.hash = '#/schedules?edit=auto-abc123';
    expect(readWorkflowEditId()).toBe('auto-abc123');
  });

  it('readWorkflowEditId 无 edit 参返回 null', () => {
    window.location.hash = '#/schedules';
    expect(readWorkflowEditId()).toBeNull();
  });

  it('switchWorkflowEdit 写独立页 edit 深链', () => {
    switchWorkflowEdit('auto-x', 'schedules');
    expect(window.location.hash).toBe('#/schedules?edit=auto-x');
    expect(readWorkflowEditId()).toBe('auto-x');
  });

  it('switchWorkflowEdit(null) 清除编辑态回列表', () => {
    switchWorkflowEdit('auto-x', 'schedules');
    switchWorkflowEdit(null);
    expect(readWorkflowEditId()).toBeNull();
    expect(window.location.hash).toBe('#/schedules');
  });

  it('useWorkflowEditId hashchange 回读（直达/后退）', () => {
    const { result } = renderHook(() => useWorkflowEditId());
    expect(result.current[0]).toBeNull();
    act(() => {
      window.location.hash = '#/schedules?edit=auto-y';
      fireEvent(window, new HashChangeEvent('hashchange')); // jsdom 不自动派发,手动触发
    });
    expect(result.current[0]).toBe('auto-y');
  });
});
