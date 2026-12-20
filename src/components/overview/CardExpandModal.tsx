// CardExpandModal —— 统计卡「放大查看」单源（LoopForge obs-expand 对齐）：
// 放在 Card 的 extra 位：一个小放大按钮，点开 Modal 重渲染同一张卡（render 工厂
// 重调组件——数据自取型卡片在放大窗口里重取一次，与 LoopForge 克隆 DOM 同效：
// 放大窗口里是完整的活卡，不是截图）。Modal 宽 960、上滑入场、esc/遮罩可关。
//
// ⚠️ 放在可点击卡（hoverable onClick 卡）的 extra 位时，按钮 onClick 必须
// stopPropagation——不然点放大按钮会连带触发卡片本身的 onClick 导航。
import { Button, Modal, Tooltip } from 'antd';
import { ExpandOutlined } from '@ant-design/icons';
import { useState } from 'react';
import type { ReactNode } from 'react';

export function CardExpandModal(props: { title: string; render: () => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip title="放大查看">
        <Button
          size="small"
          type="text"
          icon={<ExpandOutlined />}
          aria-label={`放大查看 ${props.title}`}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(true);
          }}
        />
      </Tooltip>
      <Modal
        title={props.title}
        open={open}
        onCancel={() => setOpen(false)}
        footer={null}
        width={960}
        styles={{ body: { maxHeight: '72vh', overflowY: 'auto' } }}
      >
        {open && props.render()}
      </Modal>
    </>
  );
}
