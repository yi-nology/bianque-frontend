// 会话历史第二列（LoopForge 两级壳 P0）：品牌头 + ⇄ 收起 + SessionHistory 列表 +
// 右缘拖宽。可见性=railOpen（App 持有：localStorage 偏好 + ≥1200px 默认展开 +
// 窄视口自动收起——语义自原 chat-rail 竖栏原样继承）；宽度沿用 bq.console.siderWidth
// 拖宽记忆（自 SideNav 迁入：主区保底宽钳制/双击复位不变）。
import { Button, Tooltip } from 'antd';
import { SwapOutlined } from '@ant-design/icons';
import { useRef, useState } from 'react';
import { lsGetString, lsSetString } from '../../utils/localStorage';
import { SessionHistory } from './SessionList';

// 拖宽（对标 ZCode 侧栏 ResizablePanel）：范围钳制 + 主区保底宽（拖不进红线）。
// 默认宽 304 = M2a 两级壳 spec section 8.2 口径（拖宽 200-420 记忆不变）。
const WIDTH_KEY = 'bq.console.siderWidth';
const WIDTH_DEFAULT = 304;
const WIDTH_MIN = 200;
const WIDTH_MAX = 420;
const MAIN_MIN_WIDTH = 640;

function clampSiderWidth(w: number): number {
  const byMain = window.innerWidth - MAIN_MIN_WIDTH;
  return Math.round(Math.max(WIDTH_MIN, Math.min(WIDTH_MAX, byMain, w)));
}

function loadSiderWidth(): number {
  // Number(null)=0 < WIDTH_MIN 自然落到默认宽（存储缺失/不可用同路）。
  const v = Number(lsGetString(WIDTH_KEY));
  if (Number.isFinite(v) && v >= WIDTH_MIN) return clampSiderWidth(v);
  return WIDTH_DEFAULT;
}

export function HistoryColumn(props: {
  open: boolean;
  onToggle: () => void;
  refresh: () => void;
}) {
  const { open, onToggle, refresh } = props;
  // 拖宽状态：拖拽中 rAF 直写 DOM 宽度（不触发 React 渲染，松手才提交），
  // 松手一次性落 state + localStorage；双击复位默认宽。手柄贴列右缘。
  const [width, setWidth] = useState(loadSiderWidth);
  const resizeHandleRef = useRef<HTMLDivElement | null>(null);
  const resetWidth = () => {
    setWidth(clampSiderWidth(WIDTH_DEFAULT));
    lsSetString(WIDTH_KEY, String(clampSiderWidth(WIDTH_DEFAULT)));
  };
  const onResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const column = resizeHandleRef.current?.closest<HTMLElement>('.history-column');
    const handle = resizeHandleRef.current;
    if (!column || !handle) return;
    const startX = e.clientX;
    const startW = column.offsetWidth;
    let nextW = startW;
    let raf = 0;
    handle.classList.add('dragging');
    document.body.classList.add('sider-resizing');
    const onMove = (ev: PointerEvent) => {
      nextW = clampSiderWidth(startW + (ev.clientX - startX));
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0;
          column.style.width = `${nextW}px`;
        });
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (raf) cancelAnimationFrame(raf);
      handle.classList.remove('dragging');
      document.body.classList.remove('sider-resizing');
      column.style.width = ''; // 交还 React 受控样式（setWidth 与之同值，不闪跳）
      setWidth(nextW);
      lsSetString(WIDTH_KEY, String(nextW));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  if (!open) return null;

  return (
    <aside className="history-column" style={{ width }} aria-label="会话历史">
      <div className="history-column-head">
        <span className="side-brand">扁鹊 · 智能</span>
        <Tooltip title="收起会话历史栏" placement="bottom">
          <Button
            type="text"
            size="small"
            className="history-column-toggle"
            icon={<SwapOutlined />}
            onClick={onToggle}
            aria-label="收起会话历史栏"
          />
        </Tooltip>
      </div>
      <div className="side-history">
        <SessionHistory refresh={refresh} />
      </div>
      <div
        ref={resizeHandleRef}
        className="sider-resize-handle"
        onPointerDown={onResizePointerDown}
        onDoubleClick={resetWidth}
        role="separator"
        aria-orientation="vertical"
        aria-label="拖拽调整侧栏宽度，双击复位"
        title="拖拽调宽 · 双击复位"
      />
    </aside>
  );
}
