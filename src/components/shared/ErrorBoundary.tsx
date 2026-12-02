// 渲染兜底边界：单张时间线卡片抛错时不白屏整个控制台，降级为 antd Result + 双出口。
// 批A5：scope 分档（'app'=整页包裹 / 'timeline'=单卡缺省），兜底面从「刷新」单出口
// 升级为「重试 / 回总览」双出口——重试=清错原地重渲（瞬时故障自愈，不丢页面状态）；
// 回总览=清错并跳 #/overview（持久故障逃生，不困死在错误页）。App 级由 main.tsx 包裹。
//
// 批 H1 fix：懒 chunk 加载失败识别与自动刷新守卫。React.lazy 会缓存 rejected payload
// ——网络抖动导致 chunk 下载失败后，「重试」（重渲不重试 import）与「回总览」（总览
// 本身静态能恢复，但再进任何懒视图复现同一 rejection）都不彻底，唯一真实恢复是整页
// reload（清 lazy 缓存 + 重新下载 chunk）。⇒ app 级边界识别动态导入失败文案（Chrome/
// Safari/Firefox 三家特征，大小写不敏感）自动 reload；sessionStorage 旗标防循环——
// 同会话只自动 reload 一次，二次失败落既有错误面板并提示手动刷新。
import { Button, Result, Typography } from 'antd';
import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
  scope?: 'app' | 'timeline';
}

interface State {
  error: Error | null;
}

// 动态导入失败特征文案（三家浏览器实测形态，/i 兜大小写差异）：
//   Chrome  'Failed to fetch dynamically imported module: <url>'
//   Safari  'error loading dynamically imported module…'（旧版）/ 'Importing a module failed'（新版）
//   Firefox 'error loading dynamically imported module'
const CHUNK_FAILURE_RE =
  /(failed to fetch dynamically imported module|error loading dynamically imported module|importing a module failed)/i;

// 防循环旗标 key（sessionStorage=关标签即清，比 localStorage 语义准）：同会话只自动
// reload 一次——首次失败先落旗标再 reload，旗标跨 reload 幸存 ⇒ 再失败说明非瞬时
// （或网络仍断），不再 reload，落错误面板交还用户手动刷新。
const CHUNK_RELOAD_FLAG = 'chunk-reload-flag';

// sessionStorage 防御读/写（隐私模式等场景可能抛错）：读失败=null（视为无旗标），
// 写失败=放弃（永不自动刷新，安全侧降级）。
function flagGet(): string | null {
  try {
    return sessionStorage.getItem(CHUNK_RELOAD_FLAG);
  } catch {
    return null;
  }
}

function flagSet(): void {
  try {
    sessionStorage.setItem(CHUNK_RELOAD_FLAG, '1');
  } catch {
    /* 旗标落不了 ⇒ 后续失败也不自动刷新，安全侧 */
  }
}

function isChunkFailure(error: Error): boolean {
  return CHUNK_FAILURE_RE.test(error.message || String(error));
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ErrorBoundary] 渲染异常（scope=%s）：', this.props.scope ?? 'timeline', error, info.componentStack);
    // 懒 chunk 失败自动刷新（仅 app 级；timeline 单卡级仍走重试/回总览双出口）。
    // 首次失败：落旗标 → reload（副作用落 componentDidCatch，render 期保持纯）。
    if (this.props.scope === 'app' && isChunkFailure(error) && flagGet() == null) {
      flagSet();
      window.location.reload();
    }
  }

  // 出口一「重试」：仅清错误态，子组件原地重渲——瞬时故障（网络抖动/瞬态坏数据）自愈，
  // 不整页 reload（丢组件状态）。若故障仍在，render 再抛会被本边界再次接住，不白屏。
  // ⚠️ 对懒 chunk 失败无效（lazy 缓存 rejected payload，重渲不重试 import）——该场景
  // 已被上面的自动 reload 分流，见批 H1 fix 注。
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
      // chunk 失败「卡死」形态（旗标已在=自动刷新已用过）：双出口恢复不了，补手动
      // 刷新提示——既有面板保留（重试对非 chunk 成分仍可能有用），不吞不猜。
      const chunkStuck = isApp && isChunkFailure(this.state.error) && flagGet() != null;
      return (
        <Result
          status="error"
          title={isApp ? '页面渲染出错' : '时间线渲染出错'}
          subTitle={
            <>
              {this.state.error.message || String(this.state.error)}
              {chunkStuck && (
                <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
                  页面分包资源加载失败（重试/切页无法恢复），网络恢复后请刷新页面
                </Typography.Text>
              )}
            </>
          }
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
