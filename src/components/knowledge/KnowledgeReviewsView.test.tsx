// 知识审核台（M5-D）组件测试：候选列表渲染口径、批准动作、驳回理由必填、
// 详情抽屉取全文。钉的是「危险动作的闸不被 UI 绕过」——驳回无理由必须在
// 前端先拦（后端 400 只是兜底，不该让用户点一次才看到报错）。
// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { KnowledgeReviewsView } from './KnowledgeReviewsView';
import {
  approveKnowledgeReview,
  getKnowledgeReview,
  listKnowledgeReviews,
  rejectKnowledgeReview,
  type KnowledgeReviewView,
} from '../../api/knowledge';

const wrap = (ui: React.ReactElement) => render(<AntApp>{ui}</AntApp>);

beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});

vi.mock('../../api/knowledge', () => ({
  listKnowledgeReviews: vi.fn(),
  getKnowledgeReview: vi.fn(),
  approveKnowledgeReview: vi.fn(),
  rejectKnowledgeReview: vi.fn(),
}));

const pendingRow: KnowledgeReviewView = {
  id: 7,
  doc_path: 'cases/c1.md',
  title: '案例 c1',
  status: 'pending',
  submitted_by: 'flywheel',
  reviewed_by: '',
  note: '',
  created_at: 1760000000,
  updated_at: 1760000000,
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('KnowledgeReviewsView', () => {
  it('待审列表：标题/目标路径/提交人（飞轮）/状态', async () => {
    vi.mocked(listKnowledgeReviews).mockResolvedValue({ items: [pendingRow], total: 1 });
    wrap(<KnowledgeReviewsView />);
    expect(await screen.findByText('案例 c1')).toBeTruthy();
    expect(screen.getByText('cases/c1.md')).toBeTruthy();
    expect(screen.getByText('飞轮')).toBeTruthy();
    // 「待审」在筛选器与状态列各一处（antd Segmented 也渲染同名标签）。
    expect(screen.getAllByText('待审').length).toBeGreaterThanOrEqual(2);
    expect(listKnowledgeReviews).toHaveBeenCalledWith('pending', 100);
  });

  it('批准：确认弹窗后调用批准端点并刷新清单', async () => {
    vi.mocked(listKnowledgeReviews).mockResolvedValue({ items: [pendingRow], total: 1 });
    vi.mocked(approveKnowledgeReview).mockResolvedValue({ ...pendingRow, status: 'approved', reviewed_by: 'admin' });
    wrap(<KnowledgeReviewsView />);
    const approveBtn = (await screen.findAllByRole('button', { name: /批\s*准/ }))[0];
    fireEvent.click(approveBtn);
    await waitFor(() =>
      expect(document.querySelectorAll('.ant-modal-confirm .ant-btn-primary').length).toBeGreaterThan(0),
    );
    fireEvent.click(document.querySelector('.ant-modal-confirm .ant-btn-primary') as HTMLElement);
    await waitFor(() => expect(approveKnowledgeReview).toHaveBeenCalledWith(7));
    await waitFor(() => expect(listKnowledgeReviews).toHaveBeenCalledTimes(2));
  });

  it('驳回：无理由时确认按钮禁用；填理由后调用驳回端点', async () => {
    vi.mocked(listKnowledgeReviews).mockResolvedValue({ items: [pendingRow], total: 1 });
    vi.mocked(rejectKnowledgeReview).mockResolvedValue({ ...pendingRow, status: 'rejected', reviewed_by: 'admin', note: '内容不合规' });
    wrap(<KnowledgeReviewsView />);
    const rejectBtn = (await screen.findAllByRole('button', { name: /驳\s*回/ }))[0];
    fireEvent.click(rejectBtn);
    const textarea = await screen.findByPlaceholderText(/驳回理由/);
    const footerBtn = document.querySelector('.ant-modal-footer .ant-btn-dangerous') as HTMLButtonElement;
    expect(footerBtn).toBeTruthy();
    expect(footerBtn.disabled).toBe(true);

    fireEvent.change(textarea, { target: { value: '内容不合规' } });
    await waitFor(() => expect(footerBtn.disabled).toBe(false));
    fireEvent.click(footerBtn);
    await waitFor(() => expect(rejectKnowledgeReview).toHaveBeenCalledWith(7, '内容不合规'));
  });

  it('详情：按 id 取全文并渲染（列表载荷不含全文）', async () => {
    vi.mocked(listKnowledgeReviews).mockResolvedValue({ items: [pendingRow], total: 1 });
    vi.mocked(getKnowledgeReview).mockResolvedValue({ review: pendingRow, content: '# 待写回正文' });
    wrap(<KnowledgeReviewsView />);
    fireEvent.click(await screen.findByText('案例 c1'));
    expect(await screen.findByText('待写回正文')).toBeTruthy();
    expect(getKnowledgeReview).toHaveBeenCalledWith(7);
  });
});