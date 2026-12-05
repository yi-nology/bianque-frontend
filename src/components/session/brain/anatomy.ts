// 诊断大脑渲染常量与状态色（自 BrainView.tsx 拆出，行为逐字）：回放速度档/详情卡
// 分组页宽/矢状面脑形剪影路径/环节状态色。纯展示面，无状态依赖。
import { STATUS_COLORS } from '../../../runtime/projections/brain';

export const PLAY_SPEEDS = [
  { label: '0.5×', ms: 700 },
  { label: '1×', ms: 350 },
  { label: '2×', ms: 160 },
  { label: '4×', ms: 70 },
];

// 全量列表每组先渲染的头几条（其余「展开余 N 条」）——千条工具事件不全量进 DOM
export const GROUP_PAGE = 30;

// 矢状面脑形剪影（批次一百五十六「形象化」，浏览器视检四轮定型）：额叶朝左的大脑主体
// （额极陡/颞下缘双波起伏/枕极收）+独立小脑豆形+斜出脑干+脑沟装饰线，与 REGION_DEFS
// 解剖示意位对齐（九区全部落颅内）。纯装饰底形：只描轮廓+极淡填充，不承担数据语义
// （数据语义仍在圆点身份色/外环/半径）。
export const BRAIN_MAIN =
  'M 74 190 C 68 146, 88 96, 140 66 C 196 38, 268 20, 348 16 C 424 12, 498 24, 556 52 ' +
  'C 614 78, 656 114, 676 150 C 692 176, 694 202, 678 224 C 664 242, 644 250, 622 252 ' +
  'C 600 258, 580 268, 566 284 C 556 306, 548 322, 536 334 C 498 346, 452 344, 416 334 ' +
  'C 376 350, 322 352, 272 334 C 224 316, 172 288, 136 252 C 108 228, 84 214, 74 190 Z';
export const BRAIN_CEREBELLUM =
  'M 596 262 C 640 248, 684 262, 694 292 C 702 320, 682 346, 644 352 C 608 357, 578 344, 570 318 C 564 296, 572 274, 596 262 Z';
export const BRAIN_STEM =
  'M 448 330 C 458 350, 468 368, 478 386 L 510 386 C 500 362, 490 340, 482 318 C 470 324, 458 328, 448 330 Z';
// 脑沟装饰线（中央沟/顶枕沟/颞沟+小脑沟）：低对比，只给「脑回」质感
export const BRAIN_GROOVES =
  'M 340 22 C 330 56, 318 90, 306 120 M 552 58 C 538 88, 526 114, 520 142 M 152 268 C 220 300, 300 312, 380 308';
export const BRAIN_CEREB_GROOVES = 'M 600 262 C 612 286, 616 310, 610 342 M 636 256 C 648 282, 652 310, 644 344';

// statusColor 环节状态色（二百二十二章回条与二百三十一瀑布行同源语义：失败红/进行中
// 蓝/成功绿/未知灰）。
export function statusColor(status: string): string {
  return status === 'failed'
    ? STATUS_COLORS.error
    : status === 'running' || status === 'waiting_approval'
      ? 'var(--fn-color-brand)'
      : status === 'succeeded'
        ? 'var(--fn-color-success)'
        : 'var(--text-secondary)';
}