// 新建工作流向导：三步流转、slug 派生、模板选择、产出草稿（不落库）。
//
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChainCreateWizard, type ChainCreateDraft } from './ChainCreateWizard';

beforeAll(() => {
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
});

afterEach(cleanup);

function renderWizard() {
  const onCreate = vi.fn<(d: ChainCreateDraft) => void>();
  const onCancel = vi.fn();
  render(<ChainCreateWizard open onCancel={onCancel} onCreate={onCreate} />);
  return { onCreate, onCancel };
}

function fillInfo(name = 'disk triage') {
  fireEvent.change(screen.getByPlaceholderText('例如：主机磁盘告警分诊'), { target: { value: name } });
}

describe('ChainCreateWizard', () => {
  it('第一步名称派生 slug，非法 slug 阻止下一步', () => {
    renderWizard();
    const next = screen.getByRole('button', { name: '下一步' });
    expect((next as HTMLButtonElement).disabled).toBe(true);
    fillInfo();
    const slug = screen.getByPlaceholderText('workflow/custom/disk-triage') as HTMLInputElement;
    expect(slug.value).toBe('workflow/custom/disk-triage');
    expect((next as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(slug, { target: { value: 'bad slug' } });
    expect(screen.getByText('格式须匹配 workflow/custom/[a-z0-9-]+')).toBeTruthy();
    expect((next as HTMLButtonElement).disabled).toBe(true);
  });

  it('选择告警分诊模板并创建：产出 4 节点 3 边的草稿', () => {
    const { onCreate } = renderWizard();
    fillInfo();
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    expect(screen.getByText('选择一个起点')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /告警分诊流/ }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    expect(screen.getByText('告警分诊流')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '创建并进入画布' }));
    expect(onCreate).toHaveBeenCalledTimes(1);
    const draft = onCreate.mock.calls[0][0];
    expect(draft.autoFocusNl).toBe(false);
    expect(draft.spec.slug).toBe('workflow/custom/disk-triage');
    expect(draft.spec.name).toBe('disk triage');
    expect(draft.spec.nodes).toHaveLength(4);
    expect(draft.spec.edges).toHaveLength(3);
  });

  it('AI 起点置 autoFocusNl；空白起点产出空图', () => {
    const { onCreate } = renderWizard();
    fillInfo('ai flow');
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.click(screen.getByRole('radio', { name: /AI 一句话生成/ }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.click(screen.getByRole('button', { name: '创建并进入画布' }));
    const ai = onCreate.mock.calls[0][0];
    expect(ai.autoFocusNl).toBe(true);
    expect(ai.spec.nodes).toHaveLength(4);
  });

  it('空白画布：空图并给出无入口提示', () => {
    const { onCreate } = renderWizard();
    fillInfo('blank flow');
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.click(screen.getByRole('radio', { name: /空白画布/ }));
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    expect(screen.getByText(/图无入口节点/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '创建并进入画布' }));
    const draft = onCreate.mock.calls[0][0];
    expect(draft.spec.nodes).toEqual([]);
    expect(draft.spec.edges).toEqual([]);
  });

  it('可以返回上一步，取消走 onCancel', () => {
    const { onCancel } = renderWizard();
    fillInfo();
    fireEvent.click(screen.getByRole('button', { name: '下一步' }));
    fireEvent.click(screen.getByRole('button', { name: '上一步' }));
    expect(screen.getByPlaceholderText('例如：主机磁盘告警分诊')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));
    expect(onCancel).toHaveBeenCalled();
  });
});
