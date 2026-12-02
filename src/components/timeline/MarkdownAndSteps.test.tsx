// Markdown 渲染器 + 部分放行步骤选择器对等用例（M2b，G34 缺口补齐）：
// GFM 表格/代码高亮/复制钮；勾选子集与全选/清空语义（全选=全量放行归一提示）。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../utils/clipboard', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/clipboard')>();
  return { ...actual, copyText: vi.fn().mockResolvedValue(undefined) };
});

import { copyText } from '../../utils/clipboard';
import Markdown from './Markdown';
import { PartialStepsPicker } from './PartialStepsPicker';

afterEach(() => cleanup());
beforeEach(() => vi.clearAllMocks());

describe('Markdown 渲染器', () => {
  it('GFM 表格 + 代码块语言标 + 复制钮（复制原文去尾换行）', async () => {
    const md = '# 诊断报告\n\n| 项 | 值 |\n| - | - |\n| 磁盘 | 92% |\n\n```bash\ndf -h /\n```\n';
    const { container } = render(<Markdown text={md} />);
    expect(screen.getByText('诊断报告')).toBeTruthy();
    expect(container.querySelector('table')).toBeTruthy();
    expect(container.textContent).toContain('磁盘');
    expect(screen.getByText('bash')).toBeTruthy();
    expect(container.textContent).toContain('df -h /');
    fireEvent.click(screen.getByRole('button', { name: '复制' }));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith('df -h /'));
    expect(await screen.findByText('已复制')).toBeTruthy();
  });

  it('纯文本段落/列表正常渲染', () => {
    render(<Markdown text={'- 第一项\n- 第二项'} />);
    expect(screen.getByText('第一项')).toBeTruthy();
    expect(screen.getByText('第二项')).toBeTruthy();
  });
});

describe('PartialStepsPicker 部分放行', () => {
  const steps = ['1. 检查磁盘水位', '2. 清理旧日志', '3. 复核服务状态'];

  it('全选/清空与子集勾选语义', () => {
    const onChange = vi.fn();
    const { rerender } = render(<PartialStepsPicker steps={steps} selected={[]} onChange={onChange} />);
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: /全\s*选/ }));
    expect(onChange).toHaveBeenCalledWith([1, 2, 3]);

    // 全选态：按钮变「清空」，且明示等同全量放行（不按子集上报）
    rerender(<PartialStepsPicker steps={steps} selected={[1, 2, 3]} onChange={onChange} />);
    expect(screen.getByRole('button', { name: /清\s*空/ })).toBeTruthy();
    expect(screen.getByText(/已全选：等同批准全部步骤/)).toBeTruthy();

    // 子集态：勾第 2 步 → [1,2]；提示只执行所选步
    rerender(<PartialStepsPicker steps={steps} selected={[1]} onChange={onChange} />);
    fireEvent.click(screen.getByRole('checkbox', { name: /清理旧日志/ }));
    expect(onChange).toHaveBeenLastCalledWith([1, 2]);
    expect(screen.getByText(/部分放行模式：将只执行第 1 步/)).toBeTruthy();
  });
});