// 节点级重跑弹窗（M3-C3，spec §5.3 / kernel issue 561 Reopen/ForceRun）：
// 仅终态链会话可用；节点清单从本会话 chain_node 事件投影（node_id/path + 最近状态），
// reopen=目标+依赖闭包级联、force=仅目标（其余复用节点产物）。
//
// 消费面：SessionHeader「更多」菜单 → 本弹窗；成功后服务端原子完成「种子锚点→重开会话→
// 同输入再跑」，前端只需关闭弹窗（会话状态由既有轮询/SSE 刷新）。
import { App as AntApp, Form, Modal, Radio, Select, Space, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { errMsg } from '../../api/client';
import { rerunSessionNode } from '../../api/sessions';
import type { SessionView } from '../../types/api';
import type { WireEvent } from '../../types/domain';
import { useSessionStore } from '../../store/sessionStore';
import { EmptyState } from '../shared/StateViews';

export interface ChainNodeVM {
  id: string;
  status: string;
  label: string;
}

// chainNodesOf 事件 → 节点清单（node_id 优先；旧 v2 树模型回退 path）。同节点多事件取
// 最近一次状态（事件按 id 递增，后写覆盖）。只认链会话（无 chain_node = 空清单）。
export function chainNodesOf(events: WireEvent[]): ChainNodeVM[] {
  const map = new Map<string, ChainNodeVM>();
  for (const e of events) {
    if (e.type !== 'chain_node') continue;
    const p = (e.payload ?? {}) as Record<string, unknown>;
    const id = String(p.node_id ?? p.path ?? '').trim();
    if (!id) continue;
    const type = String(p.node_type ?? '').trim();
    map.set(id, {
      id,
      status: String(p.status ?? ''),
      label: type ? `${id} · ${type}` : id,
    });
  }
  return [...map.values()];
}

const STATUS_COLOR: Record<string, string> = {
  succeeded: 'green', skipped: 'default', failed: 'red', running: 'processing',
  waiting: 'gold', approved: 'green', rejected: 'red', expired: 'orange', blocked: 'red',
};

export function RerunNodeModal(props: { session: SessionView; open: boolean; onClose: () => void }) {
  const { session, open, onClose } = props;
  const { message } = AntApp.useApp();
  const events = useSessionStore((s) => s.events);
  const nodes = useMemo(() => chainNodesOf(events), [events]);
  const [nodeID, setNodeID] = useState<string>('');
  const [mode, setMode] = useState<'reopen' | 'force'>('reopen');
  const [busy, setBusy] = useState(false);
  const active = nodeID || nodes[0]?.id || '';
  const activeNode = nodes.find((n) => n.id === active);

  const submit = async () => {
    if (!active) {
      message.warning('请选择要重跑的节点');
      return;
    }
    setBusy(true);
    try {
      const r = await rerunSessionNode(session.session_id, active, mode);
      message.success(`已重开会话：本次执行 ${r.run.length} 个节点（复用 ${r.skip.length} 个）`);
      setNodeID('');
      setMode('reopen');
      onClose();
    } catch (e) {
      message.error(errMsg(e, '节点重跑失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="重试节点（节点级重跑）"
      open={open}
      onOk={() => void submit()}
      onCancel={onClose}
      okText="开始重跑"
      cancelText="取消"
      confirmLoading={busy}
      destroyOnHidden
    >
      {nodes.length === 0 ? (
        <EmptyState title="本会话没有可重跑的链节点" hint="仅链式会话在终态后可做节点级重跑" />
      ) : (
        <Form layout="vertical" preserve={false}>
          <Form.Item label="目标节点">
            <Select
              value={active}
              onChange={setNodeID}
              options={nodes.map((n) => ({
                value: n.id,
                label: (
                  <Space size={6}>
                    <span className="mono">{n.label}</span>
                    {n.status ? <Tag color={STATUS_COLOR[n.status]}>{n.status}</Tag> : null}
                  </Space>
                ),
              }))}
            />
          </Form.Item>
          <Form.Item label="重跑模式" extra="reopen=目标及下游依赖闭包一并重跑；force=仅目标重跑，其余已完成节点复用产物。">
            <Radio.Group value={mode} onChange={(e) => setMode(e.target.value as 'reopen' | 'force')}>
              <Radio value="reopen">重开（级联下游）</Radio>
              <Radio value="force">强制重跑（仅此节点）</Radio>
            </Radio.Group>
          </Form.Item>
          <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>
            重跑会以同一原始输入重开会话并消耗一次提问额度；条件/审批/通知类节点不产节点产物，
            重跑时会重新判定或重新提审（沿用续跑边界）。
            {activeNode ? ` 当前节点状态：${activeNode.status || '未知'}。` : ''}
          </Typography.Paragraph>
        </Form>
      )}
    </Modal>
  );
}