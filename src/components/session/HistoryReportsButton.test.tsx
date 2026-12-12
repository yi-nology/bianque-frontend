// @vitest-environment jsdom
// 历史报告按钮顶层判定回归（二百一十八）：旧过滤 (depth??0)===0 与引擎深度约定
// （1=顶层/2=子步、全仓无人建 depth 0）错位——按钮自一批五十 B 落地起从未显形
//（sess-1007-fqw8ks8r 实弹：两轮报告俱全却无入口）。改 parent_step_id 判定后：
// depth=1 的真实顶层报告环节必须显形。
import { afterEach, describe, expect, it, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { HistoryReportsButton } from './HistoryReportsButton';
import { useSessionStore } from '../../store/sessionStore';
import type { StepView } from '../../types/api';

function topStep(id: number, report: string): StepView {
  return {
    id,
    agent_slug: 'imports/docker-analyst',
    step_type: 'readonly',
    status: 'succeeded',
    error: '',
    report,
    parent_step_id: 0,
    seq: id,
    depth: 1,
    started_at: '',
    finished_at: '',
  };
}

describe('HistoryReportsButton 顶层判定', () => {
  beforeEach(() => {
    useSessionStore.setState({ steps: [] });
  });

  afterEach(() => cleanup());

  it('depth=1 顶层报告环节显形（引擎约定顶层=1；旧过滤恒假=死按钮）', () => {
    useSessionStore.setState({
      steps: [topStep(1, '{"conclusion":"a"}'), topStep(2, '{"conclusion":"b"}')],
    });
    render(
      <AntApp>
        <HistoryReportsButton />
      </AntApp>,
    );
    expect(screen.getByText('历史报告（2）')).toBeTruthy();
  });

  it('子环节（parent≠0）不算独立轮', () => {
    const child: StepView = { ...topStep(2, '{"conclusion":"c"}'), parent_step_id: 1, depth: 2 };
    useSessionStore.setState({
      steps: [topStep(1, '{"conclusion":"a"}'), child],
    });
    render(
      <AntApp>
        <HistoryReportsButton />
      </AntApp>,
    );
    expect(screen.queryByText(/历史报告/)).toBeNull();
  });

  it('单报告轮不显形（尾卡已覆盖）', () => {
    useSessionStore.setState({ steps: [topStep(1, '{"conclusion":"a"}')] });
    render(
      <AntApp>
        <HistoryReportsButton />
      </AntApp>,
    );
    expect(screen.queryByText(/历史报告/)).toBeNull();
  });

  it('抽屉：文案=「报告 N · 环节」；←/→ 切换（首份时上一份禁用）', async () => {
    useSessionStore.setState({
      steps: [topStep(1, '{"conclusion":"a"}'), topStep(2, '{"conclusion":"b"}')],
    });
    render(
      <AntApp>
        <HistoryReportsButton />
      </AntApp>,
    );
    fireEvent.click(screen.getByText('历史报告（2）'));
    expect(await screen.findByText('报告 1 · docker-analyst')).toBeTruthy();
    expect(screen.getByText('报告 2 · docker-analyst')).toBeTruthy();
    const prev = screen.getByRole('button', { name: '上一份报告' }) as HTMLButtonElement;
    const next = screen.getByRole('button', { name: '下一份报告' }) as HTMLButtonElement;
    expect(prev.disabled).toBe(true);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(prev.disabled).toBe(false);
    expect(next.disabled).toBe(true);
  });

  it('Markdown 懒加载：按钮已在屏上时渲染器仍未加载，抽屉正文要渲染时才加载', async () => {
    // Markdown 渲染器经懒加载边界引入（vite8 升级实弹）：本组件挂在会话头——首屏、不参与
    // 路由分包。它若静态 import Markdown，react-markdown 生态整块（markdown-vendor，300kB+）
    // 就被拉上首屏（ReportCard 那边的按需加载白做）。产物上由构建闸（vite.config.ts 的
    // first-screen-lazy 判据）拦；这里守组件自己的行为：正文真要渲染时才加载。
    //
    // 观测方式：重置模块 registry 后用 vi.doMock 注册带本地 spy 的**新工厂**，再动态引入
    // 组件——静态 import 会在「引入组件」时触发工厂，懒加载则要等正文渲染才触发。
    // （文件级 vi.mock 的工厂在 resetModules 后不会重新求值，spy 计数不反映加载行为。）
    vi.resetModules();
    const load = vi.fn();
    vi.doMock('../timeline/Markdown', () => {
      load();
      return { default: ({ text }: { text: string }) => <div data-testid="history-report-md">{text}</div> };
    });
    // store 也从新 registry 取——否则组件拿到的是另一份 store 实例，步骤恒空、按钮不显形。
    const [{ HistoryReportsButton: FreshButton }, { useSessionStore: freshStore }] = await Promise.all([
      import('./HistoryReportsButton'),
      import('../../store/sessionStore'),
    ]);
    freshStore.setState({
      steps: [topStep(1, '{"conclusion":"a"}'), topStep(2, '{"conclusion":"b"}')],
    });
    render(
      <AntApp>
        <FreshButton />
      </AntApp>,
    );
    expect(screen.getByText('历史报告（2）')).toBeTruthy();
    expect(load).not.toHaveBeenCalled(); // 按钮已在屏上，markdown 渲染器仍未加载

    fireEvent.click(screen.getByText('历史报告（2）'));
    expect(await screen.findByTestId('history-report-md')).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
    vi.doUnmock('../timeline/Markdown');
  });
});
