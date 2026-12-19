// 会话主需求关联（LoopForge §会话、输入与产物「会话主需求仍可关联、更换和解除」）：
// 头部次行需求徽标——已关联显示标题（Popover 可更换/解除），未关联给弱入口「+ 需求」。
// 数据面复用需求域既有端点（getRequirement / listRequirements / linkRequirement /
// unlinkRequirement）：关联写 bq_session.requirement_id（后端 LinkSession 同款，
// 新关联覆盖旧关联=更换）；解除走 unlinkRequirement；会话详情经 retryDetail 回刷新。
import { App as AntApp, Button, Input, Popover, Tag, Tooltip, Typography } from 'antd';
import { LinkOutlined } from '@ant-design/icons';
import { useEffect, useMemo, useState } from 'react';
import { errMsg } from '../../api/client';
import {
  getRequirement, linkRequirement, listRequirements, unlinkRequirement,
} from '../../api/requirements';
import { useSessionStore } from '../../store/sessionStore';
import type { SessionView } from '../../types/api';
import type { RequirementView } from '../../api/requirements';

const STATUS_LABEL: Record<string, string> = {
  open: '待处理',
  in_progress: '进行中',
  done: '已完成',
  cancelled: '已取消',
  failed: '失败',
};
const STATUS_COLOR: Record<string, string> = {
  open: 'default',
  in_progress: 'processing',
  done: 'success',
  cancelled: 'default',
  failed: 'error',
};
const PRIORITY_LABEL: Record<string, string> = {
  low: '低', medium: '中', high: '高', urgent: '紧急',
};

export function SessionRequirementTag({ session, readonly = false }: { session: SessionView; readonly?: boolean }) {
  const { message } = AntApp.useApp();
  const retryDetail = useSessionStore((s) => s.retryDetail);
  const rid = (session.requirement_id ?? '').trim();
  const [detached, setDetached] = useState(false);
  const activeRid = detached ? '' : rid;
  const activeNum = /^\d+$/.test(activeRid) ? Number(activeRid) : NaN;
  const [current, setCurrent] = useState<RequirementView | null>(null);
  const [currentLoading, setCurrentLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<RequirementView[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [listErr, setListErr] = useState('');
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState('');

  // 会话切换/关联变化：复位本地态并拉当前需求（失败回落「需求 #id」不阻塞）。
  useEffect(() => {
    setDetached(false);
    setCurrent(null);
  }, [rid]);
  useEffect(() => {
    if (!Number.isFinite(activeNum)) return;
    let alive = true;
    setCurrentLoading(true);
    void getRequirement(activeNum)
      .then((r) => {
        if (alive) setCurrent(r);
      })
      .catch(() => {
        // 需求已删除/不可见：回落 ID 展示，仍可更换/解除。
        if (alive) setCurrent(null);
      })
      .finally(() => {
        if (alive) setCurrentLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [activeNum]);

  const loadList = () => {
    setListLoading(true);
    setListErr('');
    void listRequirements({ limit: 100 })
      .then((r) => setItems(r.items ?? []))
      .catch(() => setListErr('需求列表加载失败，请重试'))
      .finally(() => setListLoading(false));
  };
  const onOpenChange = (next: boolean) => {
    if (readonly) return;
    setOpen(next);
    if (next && items.length === 0 && !listLoading) loadList();
  };
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? items.filter((r) => r.title.toLowerCase().includes(q) || String(r.requirement_id).includes(q))
      : items;
    return list.slice(0, 50);
  }, [items, query]);

  const label = activeRid ? (current?.title || `需求 #${activeRid}`) : '';
  const triggerTip = activeRid
    ? `${label}${current ? ` · ${STATUS_LABEL[current.status] ?? current.status} · 优先级 ${PRIORITY_LABEL[current.priority] ?? current.priority}` : ''}`
    : '关联主需求：关联后需求台账可追溯到本会话';

  if (readonly) {
    if (!activeRid) return null;
    return (
      <Tooltip title={triggerTip}>
        <Tag icon={<LinkOutlined />} color="blue" style={{ marginRight: 0 }} className="mono">
          {currentLoading ? '需求…' : label}
        </Tag>
      </Tooltip>
    );
  }

  const linkTo = (req: RequirementView) => {
    if (req.requirement_id === activeNum && !detached) return;
    setSaving(`link-${req.requirement_id}`);
    void linkRequirement(req.requirement_id, session.session_id)
      .then(() => {
        message.success(`已关联需求「${req.title}」`);
        setDetached(false);
        setCurrent(req);
        setOpen(false);
        retryDetail();
      })
      .catch((e) => message.error(errMsg(e, '关联需求失败')))
      .finally(() => setSaving(''));
  };

  const unlink = () => {
    if (!Number.isFinite(activeNum)) return;
    setSaving('unlink');
    void unlinkRequirement(activeNum, session.session_id)
      .then(() => {
        message.success('已解除需求关联');
        setDetached(true);
        setCurrent(null);
        setOpen(false);
        retryDetail();
      })
      .catch((e) => message.error(errMsg(e, '解除关联失败')))
      .finally(() => setSaving(''));
  };

  const openRequirement = () => {
    if (!Number.isFinite(activeNum)) return;
    setOpen(false);
    window.location.hash = `#/requirements/${activeNum}`;
  };

  const content = (
    <div style={{ width: 360, maxWidth: '88vw' }}>
      {activeRid && (
        <div style={{ borderBottom: '1px solid var(--border)', paddingBottom: 8, marginBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Typography.Text strong style={{ fontSize: 13, flex: 1 }} ellipsis={{ tooltip: label }}>
              {label}
            </Typography.Text>
            {current && (
              <Tag color={STATUS_COLOR[current.status] ?? 'default'} style={{ marginInlineEnd: 0 }}>
                {STATUS_LABEL[current.status] ?? current.status}
              </Tag>
            )}
          </div>
          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <Button size="small" onClick={openRequirement} disabled={!Number.isFinite(activeNum)}>
              打开需求
            </Button>
            <Button size="small" danger loading={saving === 'unlink'} disabled={!Number.isFinite(activeNum) || (!!saving && saving !== 'unlink')} onClick={unlink}>
              解除关联
            </Button>
          </div>
        </div>
      )}
      <Typography.Text type="secondary" style={{ fontSize: 11, display: 'block', marginBottom: 6 }}>
        {activeRid ? '更换为另一条需求（覆盖当前关联）：' : '选择要关联的主需求（关联后需求台账可追溯本会话）：'}
      </Typography.Text>
      <Input
        size="small"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="搜索需求标题或编号"
        allowClear
        style={{ marginBottom: 6 }}
      />
      <div style={{ maxHeight: 260, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
        {listLoading ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>正在读取需求…</Typography.Text>
        ) : listErr ? (
          <div>
            <Typography.Text type="danger" style={{ fontSize: 12 }}>{listErr}</Typography.Text>{' '}
            <Button size="small" type="link" style={{ padding: 0 }} onClick={loadList}>重试</Button>
          </div>
        ) : filtered.length === 0 ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {items.length === 0 ? '暂无可关联的需求' : '没有匹配的需求'}
          </Typography.Text>
        ) : (
          filtered.map((r) => {
            const isCurrent = r.requirement_id === activeNum && !detached;
            return (
              <button
                key={r.requirement_id}
                type="button"
                disabled={!!saving || isCurrent}
                onClick={() => linkTo(r)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6, width: '100%', textAlign: 'left',
                  padding: '5px 8px', borderRadius: 6, cursor: isCurrent ? 'default' : 'pointer',
                  border: '1px solid var(--border)',
                  background: isCurrent ? 'color-mix(in srgb, var(--fn-color-brand) 8%, transparent)' : 'transparent',
                  color: 'inherit', fontSize: 12,
                }}
              >
                <span className="mono" style={{ color: 'var(--text-secondary)', fontSize: 11 }}>
                  #{r.requirement_id}
                </span>
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.title}>
                  {r.title}
                </span>
                {isCurrent && <Tag color="blue" style={{ marginInlineEnd: 0, fontSize: 10 }}>当前</Tag>}
                <Tag color={STATUS_COLOR[r.status] ?? 'default'} style={{ marginInlineEnd: 0, fontSize: 10 }}>
                  {STATUS_LABEL[r.status] ?? r.status}
                </Tag>
                {saving === `link-${r.requirement_id}` && <span>…</span>}
              </button>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <Popover open={open} onOpenChange={onOpenChange} trigger="click" placement="bottomLeft" content={content} destroyOnHidden>
      <Tooltip title={triggerTip}>
        {activeRid ? (
          <Tag icon={<LinkOutlined />} color="blue" style={{ cursor: 'pointer', marginRight: 0 }} className="mono">
            {currentLoading ? '需求…' : label}
          </Tag>
        ) : (
          <Tag icon={<LinkOutlined />} style={{ cursor: 'pointer', marginRight: 0 }}>
            + 需求
          </Tag>
        )}
      </Tooltip>
    </Popover>
  );
}
