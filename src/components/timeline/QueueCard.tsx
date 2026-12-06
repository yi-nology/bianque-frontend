// 排队托盘（Codex/LoopForge 对齐）：贴在输入框上方的排队输入管理面——单行截断摘要 /
// 「引导」（promote 接管语义，后端协作中止当前轮立即以该输入续跑；**仅 running
// 会话真实可用**——后端 PromoteSessionInput repo 层守卫 status='running'，非 running
// 必回 4090，见 store 排队域注释）/「删除」（Popconfirm 二次确认）。状态与动作在
// sessionStore 排队域切片（loadQueue/promoteQueue/removeQueue 回刷单源），本组件只做
// 呈现与 toast 分派：错误经 isErrorCode 机器码分派（批740 ApiError 通道）——CONFLICT
// 族（4090 NoPending=条目已被消费/会话不在编排）与 404 族是「事实已变」而非故障，
// 温和提示 + 回刷对齐；其余错误 toast 兜底。任何失败都不阻塞列表（catch 内消化，
// 列表随回刷与后端对齐）。排队的自动消费是后端合同（认领下一轮消费全队列），
// 排队的自动消费是后端合同（认领下一轮消费全队列），
// 本组件无自动 promote（E1 首版的定时器自动面经评审 C-1 撤销）。
//
// 暂停态（LoopForge §会话、输入与产物）：会话 paused 且队列非空时，托盘顶部显
// 「已暂停自动发送」+「继续发送」（调既有 resume 端点）——暂停期间队列不会被消费，
// 逐条「引导」在后端守卫下必拒（非 running），故引导按钮置灰并显式提示；
// 编辑/删除仍可用（repo 只校验条目 admitted）。
import { App as AntApp, Button, Input, Modal, Popconfirm, Space, Tooltip } from 'antd';
import { ClockCircleOutlined, PauseCircleOutlined } from '@ant-design/icons';
import { useState } from 'react';
import { errMsg, isErrorCode } from '../../api/client';
import { resumeSession } from '../../api/sessions';
import { useSessionStore } from '../../store/sessionStore';
import type { QueueItemView } from '../../types/api';

// 「条目已消失」冲突族机器码（后端 errcode 契约，批A2）：CONFLICT=恢复面 4090 族
// 通用码（已消费/已移除/会话不在编排——含对非 running 会话 promote 的守卫拒绝），
// SESSION_NOT_FOUND/NOT_FOUND=会话或条目 404。
const GONE_CODES = ['CONFLICT', 'SESSION_NOT_FOUND', 'NOT_FOUND'] as const;

export function QueueCard({ sessionID, readonly = false }: { sessionID: string; readonly?: boolean }) {
  const { message } = AntApp.useApp();
  const queueItems = useSessionStore((s) => s.queueItems);
  const loadQueue = useSessionStore((s) => s.loadQueue);
  const promoteQueue = useSessionStore((s) => s.promoteQueue);
  const removeQueue = useSessionStore((s) => s.removeQueue);
  const editQueue = useSessionStore((s) => s.editQueue);
  const sessionStatus = useSessionStore((s) => s.session?.status);
  const paused = sessionStatus === 'paused';
  const [busyId, setBusyId] = useState<number | null>(null);
  const [resuming, setResuming] = useState(false);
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
      message.success('已引导，正在以该输入续跑');
    } catch (e) {
      dispatchError(e, '引导失败');
    } finally {
      setBusyId(null);
    }
  };

  const onRemove = async (item: QueueItemView): Promise<void> => {
    setBusyId(item.input_id);
    try {
      await removeQueue(sessionID, item.input_id);
      message.success('已删除排队消息');
    } catch (e) {
      dispatchError(e, '删除失败');
    } finally {
      setBusyId(null);
    }
  };

  // 继续发送（暂停态）：resume 让执行副本续跑同一轮，队列在下一轮开始照常被认领；
  // 会话状态由 session_resumed 事件回写，本组件不本地改状态（SSE 单源）。
  const onResume = async (): Promise<void> => {
    setResuming(true);
    try {
      await resumeSession(sessionID);
      message.success('已继续，排队消息将在本轮结束后自动发送');
    } catch (e) {
      message.error(errMsg(e, '继续失败'));
    } finally {
      setResuming(false);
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
    <div data-testid="queue-card" className="bq-queue-tray">
      {paused && (
        <div className="bq-queue-paused" data-testid="queue-paused">
          <PauseCircleOutlined className="bq-queue-ico" aria-hidden />
          <span className="bq-queue-paused-text">已暂停自动发送</span>
          <Button size="small" type="link" style={{ padding: 0 }} loading={resuming} onClick={() => void onResume()}>
            继续发送
          </Button>
        </div>
      )}
      {queueItems.map((item) => (
        <div className="bq-queue-row" key={item.input_id}>
          <ClockCircleOutlined className="bq-queue-ico" aria-hidden />
          <span className="bq-queue-text" title={item.text}>
            {item.text}
          </span>
          {!readonly && (
            <span className="bq-queue-actions">
              <Tooltip title={paused ? '会话已暂停，继续后可引导' : undefined}>
                <Button
                  size="small"
                  type="link"
                  style={{ padding: 0 }}
                  loading={busyId === item.input_id}
                  disabled={paused || (busyId !== null && busyId !== item.input_id)}
                  onClick={() => void onPromote(item)}
                >
                  引导
                </Button>
              </Tooltip>
              <Button
                size="small"
                type="link"
                style={{ padding: 0 }}
                disabled={busyId !== null && busyId !== item.input_id}
                onClick={() => openEdit(item)}
              >
                编辑
              </Button>
              <Popconfirm
                title="删除该排队消息？"
                description="删除后本轮不再执行该输入"
                okText="确认删除"
                cancelText="取消"
                onConfirm={() => void onRemove(item)}
              >
                <Button size="small" type="text" danger disabled={busyId !== null && busyId !== item.input_id}>
                  删除
                </Button>
              </Popconfirm>
            </span>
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
            <Button type="primary" loading={editSaving} disabled={paused} onClick={() => void onEditSave(true)}>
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
