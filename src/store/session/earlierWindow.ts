// 「加载更早」补回帧 id 集（批二百九十三追一）：capEvents 裁剪豁免名单——用户显式
// 补的历史不在 live 新帧触发裁剪时被再裁掉；豁免量级=用户点击页数，不破坏内存上界语义。
// 批H2 自 sessionStore.ts 迁出为独立模块：事件域（补页/capEvents）与会话切换域
//（selectSession/hydrateSnapshot/clearSelected 清窗）都要碰它，独立单例避免分域后
// 互相反向 import 成环。模块级单例不参与渲染，语义与原文件级 const 完全一致。
export const earlierLoadedIds = new Set<number>();
