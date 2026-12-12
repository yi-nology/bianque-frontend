// 知识审核台（M5-D）：候选 → 待审 → 批准写回 / 驳回。
//
// 为什么需要这一面：飞轮与专家产出的知识此前直写 knowledge/，错内容会**立刻**进索引
// 并被 search_knowledge 回灌后续会话——没有人工闸。knowledge.review_experts 名单内的
// 专家/链改为慢通道：候选进 bq_knowledge_review，人工批准后才写盘+索引；驳回只留审计。
//
// 口径（与后端 ReviewSvc 一致，不在前端重算）：
//  - 列表不载荷全文（候选可能上千行）⇒ 详情抽屉按 id 取；
//  - 驳回理由必填（无因=静默丢弃，后端 400 兜底，前端先拦）；
//  - 批准 = 写盘 + 增量索引；同名文件已存在 409（一期只收新文档）。
import {
  App as AntApp,
  Button,
  Card,
  Drawer,
  Empty,
  Input,
  Modal,
  Segmented,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { CheckOutlined, CloseOutlined, ReloadOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useState } from 'react';
import {
  approveKnowledgeReview,
  getKnowledgeReview,
  listKnowledgeReviews,
  rejectKnowledgeReview,
  type KnowledgeReviewDetailView,
  type KnowledgeReviewView,
} from '../../api/knowledge';
import { errMsg } from '../../api/client';
import { fmtDateTime } from '../../utils/datetime';
import Markdown from '../timeline/Markdown';

const STATUS_META: Record<string, { label: string; color: string }> = {
  pending: { label: '待审', color: 'gold' },
  approved: { label: '已批准', color: 'green' },
  rejected: { label: '已驳回', color: 'red' },
};

const fmtTime = (unix: number): string => {
  if (!unix) return '-';
  const d = new Date(unix * 1000);
  return Number.isNaN(d.getTime()) ? '-' : fmtDateTime(d.toISOString());
};

export function KnowledgeReviewsView() {
  const { message, modal } = AntApp.useApp();
  const [status, setStatus] = useState<'pending' | 'approved' | 'rejected' | ''>('pending');
  const [items, setItems] = useState<KnowledgeReviewView[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(0);
  const [detail, setDetail] = useState<KnowledgeReviewDetailView | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  // 驳回弹窗：目标行 + 理由（必填）
  const [rejectTarget, setRejectTarget] = useState<KnowledgeReviewView | null>(null);
  const [rejectNote, setRejectNote] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    void listKnowledgeReviews(status, 100)
      .then((r) => setItems(r.items ?? []))
      .catch((e) => message.error(errMsg(e, '审核清单加载失败')))
      .finally(() => setLoading(false));
  }, [status, message]);

  useEffect(load, [load]);

  const openDetail = (row: KnowledgeReviewView) => {
    void getKnowledgeReview(row.id)
      .then((d) => {
        setDetail(d);
        setDetailOpen(true);
      })
      .catch((e) => message.error(errMsg(e, '候选详情加载失败')));
  };

  const doApprove = (row: KnowledgeReviewView) => {
    modal.confirm({
      title: `批准候选「${row.title || row.doc_path}」？`,
      content: '批准后将写盘到知识目录并立即进索引（可被检索命中）；同名文件已存在时会被拒绝。',
      okText: '批准',
      onOk: async () => {
        setBusy(row.id);
        try {
          await approveKnowledgeReview(row.id);
          message.success('已批准并写回知识库');
          setDetailOpen(false);
          load();
        } catch (e) {
          message.error(errMsg(e, '批准失败'));
        } finally {
          setBusy(0);
        }
      },
    });
  };

  const doReject = async () => {
    if (!rejectTarget) return;
    if (!rejectNote.trim()) {
      message.warning('驳回必须填写理由');
      return;
    }
    setBusy(rejectTarget.id);
    try {
      await rejectKnowledgeReview(rejectTarget.id, rejectNote.trim());
      message.success('已驳回');
      setRejectTarget(null);
      setRejectNote('');
      setDetailOpen(false);
      load();
    } catch (e) {
      message.error(errMsg(e, '驳回失败'));
    } finally {
      setBusy(0);
    }
  };

  return (
    <Card
      size="small"
      title="知识审核"
      extra={
        <Space>
          <Segmented
            size="small"
            value={status}
            onChange={(v) => setStatus(v as 'pending' | 'approved' | 'rejected' | '')}
            options={[
              { label: '待审', value: 'pending' },
              { label: '已批准', value: 'approved' },
              { label: '已驳回', value: 'rejected' },
              { label: '全部', value: '' },
            ]}
          />
          <Button size="small" icon={<ReloadOutlined />} onClick={load} />
        </Space>
      }
    >
      <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>
        审核名单内专家/链的飞轮归档不直写知识库，先入候选队列；批准后才写盘并进索引
        （knowledge.review_experts 配置名单）。驳回只留审计，不触碰知识目录。
      </Typography.Text>
      <Table<KnowledgeReviewView>
        size="small"
        rowKey="id"
        loading={loading}
        dataSource={items}
        locale={{ emptyText: <Empty description={status === 'pending' ? '没有待审候选' : '没有记录'} /> }}
        pagination={{ pageSize: 20, showSizeChanger: false, showTotal: (n) => `共 ${n} 条` }}
        columns={[
          {
            title: '标题',
            dataIndex: 'title',
            ellipsis: true,
            render: (v: string, d) => <a onClick={() => openDetail(d)}>{v || d.doc_path}</a>,
          },
          { title: '目标路径', dataIndex: 'doc_path', width: 280, ellipsis: true, className: 'mono' },
          {
            title: '提交人',
            dataIndex: 'submitted_by',
            width: 110,
            render: (v: string) => (v === 'flywheel' ? <Tag color="cyan">飞轮</Tag> : <Tag>{v || '-'}</Tag>),
          },
          {
            title: '状态',
            dataIndex: 'status',
            width: 90,
            render: (v: string) => {
              const m = STATUS_META[v] ?? { label: v, color: 'default' };
              return <Tag color={m.color}>{m.label}</Tag>;
            },
          },
          {
            title: '提交时间',
            dataIndex: 'created_at',
            width: 150,
            render: (v: number) => (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {fmtTime(v)}
              </Typography.Text>
            ),
          },
          {
            title: '审核',
            dataIndex: 'reviewed_by',
            width: 130,
            render: (v: string, d) => (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {v ? `${v}${d.note ? `：${d.note}` : ''}` : '-'}
              </Typography.Text>
            ),
          },
          {
            title: '操作',
            key: 'ops',
            width: 200,
            render: (_, d) => (
              <Space size={0}>
                <Button size="small" type="link" onClick={() => openDetail(d)}>
                  查看
                </Button>
                {d.status === 'pending' && (
                  <>
                    <Button
                      size="small"
                      type="link"
                      icon={<CheckOutlined />}
                      loading={busy === d.id}
                      onClick={() => doApprove(d)}
                    >
                      批准
                    </Button>
                    <Button
                      size="small"
                      type="link"
                      danger
                      icon={<CloseOutlined />}
                      onClick={() => {
                        setRejectTarget(d);
                        setRejectNote('');
                      }}
                    >
                      驳回
                    </Button>
                  </>
                )}
              </Space>
            ),
          },
        ]}
      />

      {/* 详情：全文预览 + 待审单的批准/驳回动作（与列表动作同源） */}
      <Drawer
        title={detail ? detail.review.title || detail.review.doc_path : ''}
        size="min(760px, 92vw)"
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        destroyOnHidden
        extra={
          detail?.review.status === 'pending' ? (
            <Space>
              <Button
                size="small"
                type="primary"
                icon={<CheckOutlined />}
                loading={busy === detail.review.id}
                onClick={() => doApprove(detail.review)}
              >
                批准
              </Button>
              <Button
                size="small"
                danger
                icon={<CloseOutlined />}
                onClick={() => {
                  setRejectTarget(detail.review);
                  setRejectNote('');
                }}
              >
                驳回
              </Button>
            </Space>
          ) : undefined
        }
      >
        {detail && (
          <>
            <Space wrap size={12} style={{ marginBottom: 8 }}>
              <Tag>{detail.review.doc_path}</Tag>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                提交人 {detail.review.submitted_by || '-'} · {fmtTime(detail.review.created_at)}
              </Typography.Text>
              {detail.review.reviewed_by && (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  审核人 {detail.review.reviewed_by}
                </Typography.Text>
              )}
            </Space>
            <Card size="small" type="inner" title="待写回全文">
              <Markdown text={detail.content} />
            </Card>
          </>
        )}
      </Drawer>

      {/* 驳回理由弹窗：理由必填（后端 400 兜底，前端先拦） */}
      <Modal
        title={rejectTarget ? `驳回「${rejectTarget.title || rejectTarget.doc_path}」` : ''}
        open={!!rejectTarget}
        onCancel={() => setRejectTarget(null)}
        onOk={() => void doReject()}
        okText="驳回"
        okButtonProps={{ danger: true, disabled: !rejectNote.trim() }}
        confirmLoading={busy === rejectTarget?.id}
        destroyOnHidden
      >
        <Input.TextArea
          rows={4}
          placeholder="驳回理由（必填）——候选不会写盘，此理由留审计供提交方改进"
          value={rejectNote}
          onChange={(e) => setRejectNote(e.target.value)}
        />
      </Modal>
    </Card>
  );
}