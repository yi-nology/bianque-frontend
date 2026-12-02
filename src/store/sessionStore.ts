// 会话域 store 对外入口（批H2 拆分 shim）：实现按域拆入 ./session/（detail 详情域 /
// events 事件域 / queue 排队列，装配点 ./session/index.ts），本文件保持原路径
// re-export——全仓消费面（组件/hooks/tests 的 `useSessionStore`、`deltaKey`、
// `DeltaBucket/ThinkSpan`、`liveReportText` import 路径）零改动。
export { useSessionStore, deltaKey, liveReportText } from './session';
export type { DeltaBucket, ThinkSpan } from './session';
