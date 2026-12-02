// 懒视图的 Suspense 边界（批 H1 路由级分包）：VIEW_PANES 的 23 个懒页面视图经
// React.lazy 拆独立 chunk（App.tsx；overview 留静态），首帧挂载等待 chunk 抵达的
// 窗口由骨架态兜住
// ——octop 骨架纪律（批三百会话骨架同款）：给「将要出现什么」的占位而非白屏。
//
// 几何零跳变：骨架占位复用 `.page` 卡形（各视图根容器同款 margin/padding/圆角/
// 背景 token），视图抵达替换时布局不跳。色值全部走 token/antd 主题，无硬编码（批 G1 纪律）。
//
// 静态子件直穿：Suspense 下无挂起的子件原样渲染（OverviewView 留静态包进本壳
// 无副作用，测试第三条守住）。
import { Suspense } from 'react';
import type { ReactNode } from 'react';
import { Skeleton } from 'antd';

/** 骨架态：`.page` 卡形占位 + 骨架行（role=status 可被读屏报「加载中」）。 */
export function PaneSkeleton() {
  return (
    <div className="page" role="status" aria-label="加载中…">
      <Skeleton active title={false} paragraph={{ rows: 4 }} />
    </div>
  );
}

/** 懒视图 Suspense 壳：挂起出 PaneSkeleton，抵达后原样渲染 children。 */
export function PaneSuspense(props: { children: ReactNode }) {
  return (
    <Suspense fallback={<PaneSkeleton />}>
      {props.children}
    </Suspense>
  );
}
