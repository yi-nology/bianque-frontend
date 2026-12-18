// 运行详情 · 产物页签（LoopForge run detail 产物面对齐）：
// 列会话产物（artifact：报告导出/脚本/数据件/显式登记工具产物）的版本化交付物，
// 支持版本切换预览与下载（复用既有 artifact 端点，零新增 IDL）。
import { Alert, App as AntApp, Button, Modal, Select, Space, Spin, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ReloadOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useState } from 'react';
import {
  downloadArtifact,
  fetchArtifactContent,
  humanSize,
  listSessionArtifacts,
  type ArtifactItemView,
} from '../../api/artifacts';
import { errMsg } from '../../api/client';
import { fmtDateTime } from '../../utils/datetime';

export function RunArtifactsTab({ sessionId }: { sessionId: string }) {
  const { message } = AntApp.useApp();
  const [items, setItems] = useState<ArtifactItemView[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{ item: ArtifactItemView; seq: number } | null>(null);
  const [content, setContent] = useState('');
  const [contentLoading, setContentLoading] = useState(false);
  const [contentErr, setContentErr] = useState('');
  const [downloading, setDownloading] = useState('');

  const load = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    setError('');
    try {
      const r = await listSessionArtifacts(sessionId);
      setItems(r.items ?? []);
    } catch (e) {
      setError(errMsg(e, '产物列表加载失败'));
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const openPreview = (item: ArtifactItemView, seq?: number) => {
    const version = seq ?? item.latest_seq ?? item.versions?.[item.versions.length - 1]?.seq ?? 1;
    setPreview({ item, seq: version });
    setContent('');
    setContentErr('');
    setContentLoading(true);
    void fetchArtifactContent(item.artifact_id, version)
      .then((text) => setContent(text))
      .catch((e) => setContentErr(errMsg(e, '产物内容读取失败')))
      .finally(() => setContentLoading(false));
  };

  const switchVersion = (seq: number) => {
    if (!preview) return;
    setPreview({ item: preview.item, seq });
    setContent('');
    setContentErr('');
    setContentLoading(true);
    void fetchArtifactContent(preview.item.artifact_id, seq)
      .then((text) => setContent(text))
      .catch((e) => setContentErr(errMsg(e, '产物内容读取失败')))
      .finally(() => setContentLoading(false));
  };

  const doDownload = async (item: ArtifactItemView, seq?: number) => {
    const key = `${item.artifact_id}:${seq ?? 0}`;
    setDownloading(key);
    try {
      await downloadArtifact(item.artifact_id, item.title, seq);
    } catch (e) {
      message.error(errMsg(e, '下载失败'));
    } finally {
      setDownloading('');
    }
  };

  const columns: ColumnsType<ArtifactItemView> = [
    {
      title: '标题',
      dataIndex: 'title',
      ellipsis: true,
      render: (v: string, r) => (
        <Space size={6}>
          <span>{v}</span>
          <Tag style={{ marginInlineEnd: 0 }}>{r.kind}</Tag>
        </Space>
      ),
    },
    {
      title: '版本',
      width: 90,
      render: (_, r) => {
        const n = r.versions?.length ?? 0;
        return n > 0 ? `v${r.latest_seq}（${n} 版）` : `v${r.latest_seq}`;
      },
    },
    {
      title: '大小',
      width: 100,
      render: (_, r) => {
        const latest = r.versions?.[r.versions.length - 1];
        return latest ? humanSize(latest.size) : '—';
      },
    },
    { title: '创建人', dataIndex: 'created_by', width: 120, ellipsis: true, render: (v: string) => v || '—' },
    { title: '创建时间', dataIndex: 'created_at', width: 170, render: (v: string) => fmtDateTime(v) },
    {
      title: '操作',
      width: 150,
      render: (_, r) => (
        <Space size={4}>
          <Button size="small" type="link" style={{ padding: 0 }} onClick={() => openPreview(r)}>
            预览
          </Button>
          <Button
            size="small"
            type="link"
            style={{ padding: 0 }}
            loading={downloading === `${r.artifact_id}:0`}
            onClick={() => void doDownload(r)}
          >
            下载
          </Button>
        </Space>
      ),
    },
  ];

  if (loading && items.length === 0) {
    return (
      <div style={{ padding: 24, textAlign: 'center' }}>
        <Spin />
      </div>
    );
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          会话产物（报告导出 / 脚本 / 数据件）——每次登记追加版本；产物在平台侧，与「工作区」目标主机文件视图分域。
        </Typography.Text>
        <Button size="small" icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
          刷新
        </Button>
      </div>
      {error ? (
        <Alert type="error" showIcon title={error} style={{ marginBottom: 8 }} />
      ) : null}
      {!error && items.length === 0 ? (
        <Alert
          type="info"
          showIcon
          title="本运行暂无产物"
          description="产物由报告导出/工具登记/显式登记写入；有产物后可在此预览与下载历史版本。"
        />
      ) : items.length > 0 ? (
        <Table
          size="small"
          rowKey="artifact_id"
          columns={columns}
          dataSource={items}
          pagination={false}
          scroll={{ x: 760 }}
        />
      ) : null}

      <Modal
        title={
          preview
            ? `产物预览 · ${preview.item.title} · v${preview.seq}`
            : '产物预览'
        }
        open={!!preview}
        onCancel={() => setPreview(null)}
        destroyOnHidden
        width={760}
        footer={
          preview ? (
            <Space>
              <Button onClick={() => setPreview(null)}>关闭</Button>
              <Button
                type="primary"
                loading={downloading === `${preview.item.artifact_id}:${preview.seq}`}
                onClick={() => void doDownload(preview.item, preview.seq)}
              >
                下载此版本
              </Button>
            </Space>
          ) : null
        }
      >
        {preview ? (
          <>
            <Space size={8} wrap style={{ marginBottom: 8 }}>
              <Tag>{preview.item.kind}</Tag>
              <Tag>v{preview.seq}</Tag>
              <Select
                size="small"
                style={{ width: 140 }}
                value={preview.seq}
                aria-label="产物版本"
                onChange={(v) => switchVersion(Number(v))}
                options={(preview.item.versions ?? []).map((v) => ({
                  value: v.seq,
                  label: `v${v.seq} · ${humanSize(v.size)}${v.reason ? ` · ${v.reason}` : ''}`,
                }))}
              />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                创建人 {preview.item.created_by || '—'} · {fmtDateTime(preview.item.created_at)}
              </Typography.Text>
            </Space>
            {contentLoading ? (
              <div style={{ padding: 24, textAlign: 'center' }}><Spin /></div>
            ) : contentErr ? (
              <Alert type="error" showIcon title="内容读取失败" description={contentErr} />
            ) : (
              <pre
                className="mono"
                style={{
                  margin: 0, padding: 12, maxHeight: 480, overflow: 'auto', fontSize: 12,
                  background: 'var(--fn-bg-secondary)', borderRadius: 6, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                }}
              >
                {content || '（空内容）'}
              </pre>
            )}
          </>
        ) : null}
      </Modal>
    </div>
  );
}
