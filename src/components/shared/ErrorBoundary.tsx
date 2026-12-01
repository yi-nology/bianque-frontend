// 渲染兜底边界：单张时间线卡片抛错时不白屏整个控制台，降级为 antd Result + 双出口。
// 批A5：scope 分档（'app'=整页包裹 / 'timeline'=单卡缺省），兜底面从「刷新」单出口
// 升级为「重试 / 回总览」双出口——重试=清错原地重渲（瞬时故障自愈，不丢页面状态）；
// 回总览=清错并跳 #/overview（持久故障逃生，不困死在错误页）。App 级由 main.tsx 包裹。
import { Button, Result } from 'antd';
import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
  scope?: 'app' | 'timeline';
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ErrorBoundary] 渲染异常（scope=%s）：', this.props.scope ?? 'timeline', error, info.componentStack);
  }

  // 出口一「重试」：仅清错误态，子组件原地重渲——瞬时故障（网络抖动/瞬态坏数据）自愈，
  // 不整页 reload（丢组件状态）。若故障仍在，render 再抛会被本边界再次接住，不白屏。
  handleRetry = (): void => {
    this.setState({ error: null });
  };

  // 出口二「回总览」：清错 + 跳总览页（#/overview 是 routes.ts 注册的页面路由键，
  // assetNavStore 监听 hashchange 同步 view）——持久故障的逃生门，不被困死在兜底面。
  handleOverview = (): void => {
    this.setState({ error: null });
    window.location.hash = '#/overview';
  };

  render() {
    if (this.state.error) {
      const isApp = this.props.scope === 'app';
      return (
        <Result
          status="error"
          title={isApp ? '页面渲染出错' : '时间线渲染出错'}
          subTitle={this.state.error.message || String(this.state.error)}
          extra={
            <>
              <Button type="primary" onClick={this.handleRetry}>
                重试
              </Button>
              <Button onClick={this.handleOverview}>回总览</Button>
            </>
          }
        />
      );
    }
    return this.props.children;
  }
}
