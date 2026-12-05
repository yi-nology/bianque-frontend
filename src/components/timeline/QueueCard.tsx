// 排队中气泡（批E1）：时间线末轮报告卡之后的排队输入管理面——位次 / 两行截断摘要 /
// 「提前执行」（promote 接管语义，后端协作中止当前轮立即以该输入续跑；**仅 running
// 会话真实可用**——后端 PromoteSessionInput repo 层守卫 status='running'，非 running
// 必回 4090，见 store 排队域注释）/「撤回」（Popconfirm 二次确认）。状态与动作在
// sessionStore 排队域切片（loadQueue/promoteQueue/removeQueue 回刷单源），本组件只做
// 呈现与 toast 分派：错误经 isErrorCode 机器码分派（批740 ApiError 通道）——CONFLICT
// 族（4090 NoPending=条目已被消费/会话不在编排）与 404 族是「事实已变」而非故障，
// 温和提示 + 回刷对齐；其余错误 toast 兜底。任何失败都不阻塞列表（catch 内消化，
// 列表随回刷与后端对齐）。排队的自动消费是后端合同（认领下一轮消费全队列），
// 本组件无自动 promote（E1 首版的定时器自动面经评审 C-1 撤销）。
import { App as AntApp, Button, Input, Modal, Popconfirm, Space, Tag, Tooltip, Typography } from 'antd';
import { ClockCircleOutlined } from '@ant-design/icons';
import { useState } from 'react';
import { errMsg, isErrorCode } from '../../api/client';
import { useSessionStore } from '../../store/sessionStore';
import type { QueueItemView } from '../../types/api';

// 「条目已消失」冲突族机器码（后端 errcode 契约，批A2）：CONFLICT=恢复面 4090 族
// 通用码（已消费/已移除/会话不在编排——含对非 running 会话 promote 的守卫拒绝），
// SESSION_NOT_FOUND/NOT_FOUND=会话或条目 404。
const GONE_CODES = ['CONFLICT', 'SESSION_NOT_FOUND', 'NOT_FOUND'] as const;

// 摘要两行截断（webkit-line-clamp；grid 内 minWidth:0 防长文本撑破行）。
const clamp2: React.CSSProperties = {
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
  minWidth: 0,
  flex: 1,
};

export function QueueCard({ sessionID, readonly = false }: { sessionID: string; readonly?: boolean }) {
  const { message } = AntApp.useApp();
  const queueItems = useSessionStore((s) => s.queueItems);
  const loadQueue = useSessionStore((s) => s.loadQueue);
  const promoteQueue = useSessionStore((s) => s.promoteQueue);
  const removeQueue = useSessionStore((s) => s.removeQueue);
  const editQueue = useSessionStore((s) => s.editQueue);
  const [busyId, setBusyId] = useState<number | null>(null);
  // 编辑/引导（#10）：编辑弹窗持有条目 + 草稿；保存=仅改文本，保存并引导=同 promote 接管。
  const [editing, setEditing] = useState<QueueItemView | null>(null);
  const [editText, setEditText] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  // 空队列不渲染（含 loading 态：排队面拉取是增强面，不值得为它闪占位）
  if (queueItems.length === 0) return null;

  // 错误分派单源：冲突族=事实已变（温和 info + 回刷）；其余=真失败（error toast）。
  // 两个分支都回刷：下一拍与后端一致，列表永不被失败挂起。
  const dispatchError = (e: unknown, fallback: string): void => {
    if (GONE_CODES.some((c) => isErrorCode(e, c))) {
      message.info('该条目已不在排队中，队列已刷新');
    } else {
      message.error(errMsg(e, fallback));
    }
    void loadQueue(sessionID);
  };

  const onPromote = async (item: QueueItemView): Promise<void> => {
    setBusyId(item.input_id);
    try {
      await promoteQueue(sessionID, item.input_id);
      message.success('已提前执行，正在以该输入续跑');
    } catch (e) {
      dispatchError(e, '提前执行失败');
    } finally {
      setBusyId(null);
    }
  };

  const onRemove = async (item: QueueItemView): Promise<void> => {
    setBusyId(item.input_id);
    try {
      await removeQueue(sessionID, item.input_id);
      message.success('已撤回排队消息');
    } catch (e) {
      dispatchError(e, '撤回失败');
    } finally {
      setBusyId(null);
    }
  };

  const openEdit = (item: QueueItemView): void => {
    setEditing(item);
    setEditText(item.text);
  };

  // 保存（steer=false）/ 保存并引导（steer=true，编辑后立即以新文本接管续跑）。
  const onEditSave = async (steer: boolean): Promise<void> => {
    if (!editing) return;
    const text = editText.trim();
    if (!text) {
      message.warning('内容不能为空');
      return;
    }
    setEditSaving(true);
    try {
      await editQueue(sessionID, editing.input_id, text, steer);
      message.success(steer ? '已保存并引导执行' : '已更新排队内容');
      setEditing(null);
    } catch (e) {
      dispatchError(e, steer ? '保存并引导失败' : '保存失败');
    } finally {
      setEditSaving(false);
    }
  };

  return (
    <div
      data-testid="queue-card"
      style={{
        border: '1px solid var(--fn-border-secondary)',
        borderRadius: 10,
        padding: '8px 12px',
        margin: '6px 0 2px',
        background: 'var(--fn-bg-tertiary, transparent)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
        <ClockCircleOutlined style={{ color: 'var(--fn-color-brand)', fontSize: 12 }} />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          排队中（{queueItems.length}）· 本轮结束后自动依次执行
        </Typography.Text>
      </div>
      {queueItems.map((item, i) => (
        <div
          key={item.input_id}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 0',
            borderTop: i > 0 ? '1px dashed var(--fn-border-secondary)' : undefined,
          }}
        >
          {/* 进入位次：#1=后端认领下一轮时最先被消费的条目；「提前执行」以接管语义
              插队（协作中止当前轮立即续跑），位次其余条目仍按准入序由后端消费 */}
          <Tooltip title={i === 0 ? '下一轮优先执行' : `第 ${i + 1} 个执行`}>
            <Tag style={{ marginInlineEnd: 0 }} color={i === 0 ? 'processing' : 'default'}>
              #{i + 1}
            </Tag>
          </Tooltip>
          <Typography.Text type="secondary" style={{ fontSize: 13, ...clamp2 }} title={item.text}>
            {item.text}
          </Typography.Text>
          {!readonly && (
            <Space size={2} style={{ flexShrink: 0 }}>
              <Button
                size="small"
                type="link"
                style={{ padding: 0 }}
                disabled={busyId !== null && busyId !== item.input_id}
                onClick={() => openEdit(item)}
              >
                编辑
              </Button>
              <Button
                size="small"
                type="link"
                loading={busyId === item.input_id}
                disabled={busyId !== null && busyId !== item.input_id}
                onClick={() => void onPromote(item)}
              >
                提前执行
              </Button>
              <Popconfirm
                title="撤回该排队消息？"
                description="撤回后本轮不再执行该输入"
                okText="确认撤回"
                cancelText="取消"
                onConfirm={() => void onRemove(item)}
              >
                <Button size="small" type="text" disabled={busyId !== null && busyId !== item.input_id}>
                  撤回
                </Button>
              </Popconfirm>
            </Space>
          )}
        </div>
      ))}
      <Modal
        open={!!editing}
        title="编辑排队消息"
        okText="保存"
        cancelText="取消"
        confirmLoading={editSaving}
        onOk={() => void onEditSave(false)}
        onCancel={() => setEditing(null)}
        destroyOnHidden
        footer={(_, { OkBtn, CancelBtn }) => (
          <Space>
            <CancelBtn />
            <OkBtn />
            <Button type="primary" loading={editSaving} onClick={() => void onEditSave(true)}>
              保存并引导
            </Button>
          </Space>
        )}
      >
        <Input.TextArea
          value={editText}
          onChange={(e) => setEditText(e.target.value)}
          autoSize={{ minRows: 3, maxRows: 8 }}
          maxLength={8000}
          showCount
          placeholder="编辑后保存仅更新排队内容；「保存并引导」会中止当前轮并以新内容立即续跑"
        />
      </Modal>
    </div>
  );
}
