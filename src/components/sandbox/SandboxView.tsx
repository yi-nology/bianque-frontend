// 沙箱管理页（LoopForge「沙箱管理」设置对位，spec §5.2/§5A.5）：
// 把后端 internal/sandbox 的既有能力（生命周期/TTL 回收/sandbox_exec）做出管理面：
// 配置只读呈现 + 活跃会话清单（按 runKey 销毁/闲置回收）+ 一次性会话自检（echo 探针后销毁）。
// 配置来自服务端 conf sandbox 节（禁用态也返回归一缺省）；全部端点 admin-only。
import { App as AntApp, Alert, Button, Descriptions, Popconfirm, Space, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ReloadOutlined, SafetyCertificateOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useState } from 'react';
import {
  destroySandboxSession,
  getSandboxStatus,
  probeSandbox,
  reapSandboxSessions,
  type SandboxProbeView,
  type SandboxSessionView,
  type SandboxStatusView,
} from '../../api/sandbox';
import { errMsg } from '../../api/client';
import { fmtDateTime } from '../../utils/datetime';
import { EmptyState, ErrorState, LoadingState } from '../shared/StateViews';
import { MetricCards } from '../shared/MetricCards';

const POLL_MS = 10000;

// 秒 → 人类可读的时长（TTL 用：60s/1h/90m）。
export function fmtTtl(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '—';
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  if (sec % 3600 === 0) return `${sec / 3600}h`;
  return `${Math.floor(sec / 3600)}h${Math.round((sec % 3600) / 60)}m`;
}

// 闲置秒 → 紧凑展示（45s / 11m / 2h5m）。
export function fmtIdle(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '刚刚';
  if (sec < 60) return `${Math.floor(sec)}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}h${rem}m` : `${h}h`;
}

export function SandboxView() {
  const { message } = AntApp.useApp();
  const [data, setData] = useState<SandboxStatusView | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<SandboxProbeView | null>(null);
  const [reaping, setReaping] = useState(false);
  const [destroying, setDestroying] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const r = await getSandboxStatus();
      setData(r);
      setLoadError('');
    } catch (e) {
      if (!silent) setLoadError(errMsg(e, '沙箱状态加载失败'));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const enabled = !!data?.enabled;
  // 启用态每 10s 静默刷新活跃会话（页面隐藏跳过；失败保留存量视图）。
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => {
      if (!document.hidden) void load(true);
    }, POLL_MS);
    return () => clearInterval(t);
  }, [enabled, load]);

  const doProbe = async () => {
    setProbing(true);
    try {
      setProbe(await probeSandbox());
    } catch (e) {
      setProbe({ ok: false, output: '', latency_ms: 0, error: errMsg(e, '自检请求失败') });
    } finally {
      setProbing(false);
    }
  };

  const doReap = async () => {
    setReaping(true);
    try {
      const r = await reapSandboxSessions();
      message.success(r.reaped > 0 ? `已回收 ${r.reaped} 个闲置会话` : '没有可回收的闲置会话');
      await load(true);
    } catch (e) {
      message.error(errMsg(e, '回收失败'));
    } finally {
      setReaping(false);
    }
  };

  const doDestroy = async (runKey: string) => {
    setDestroying(runKey);
    try {
      await destroySandboxSession(runKey);
      message.success('已销毁沙箱会话');
      await load(true);
    } catch (e) {
      message.error(errMsg(e, '销毁失败'));
    } finally {
      setDestroying(null);
    }
  };

  if (loadError && !data) {
    return <ErrorState title="沙箱状态加载失败" error={loadError} onRetry={() => void load()} />;
  }
  if (!data && loading) {
    return <LoadingState rows={3} label="沙箱状态加载中…" />;
  }
  if (!data) {
    return <EmptyState title="沙箱未启用" hint="无法读取沙箱状态（服务端未装配或返回为空）" />;
  }

  const sessions = data.sessions ?? [];
  const columns: ColumnsType<SandboxSessionView> = [
    {
      title: '会话键',
      dataIndex: 'run_key',
      width: 180,
      ellipsis: true,
      render: (v: string) => (
        <Tooltip title={v}>
          <span className="mono">{v}</span>
        </Tooltip>
      ),
    },
    {
      title: '会话 ID',
      dataIndex: 'session_id',
      width: 180,
      ellipsis: true,
      render: (v: string) => (
        <Tooltip title={v}>
          <span className="mono">{v}</span>
        </Tooltip>
      ),
    },
    { title: '创建时间', dataIndex: 'created_at', width: 160, render: (v: string) => fmtDateTime(v) },
    { title: '最近使用', dataIndex: 'last_used_at', width: 160, render: (v: string) => fmtDateTime(v) },
    { title: '闲置', dataIndex: 'idle_seconds', width: 90, render: (v: number) => fmtIdle(v) },
    {
      title: '状态',
      dataIndex: 'expired',
      width: 90,
      render: (v: boolean) => (v ? <Tag color="orange">已过期</Tag> : <Tag color="success">活跃</Tag>),
    },
    {
      title: '操作',
      width: 90,
      render: (_, r) => (
        <Popconfirm
          title="销毁该沙箱会话？"
          description="会话内未落盘的工作目录/依赖将一并丢弃，下次调用会重建新会话。"
          okText="销毁"
          cancelText="取消"
          onConfirm={() => void doDestroy(r.run_key)}
        >
          <Button size="small" danger loading={destroying === r.run_key}>销毁</Button>
        </Popconfirm>
      ),
    },
  ];

  return (
    <div className="page">
      <MetricCards
        items={[
          {
            key: 'enabled',
            label: '运行状态',
            value: data.enabled ? '已启用' : '未启用',
            tone: data.enabled ? 'ok' : 'warn',
            hint: 'sandbox.enabled（缺省关）',
          },
          {
            key: 'backend',
            label: '后端',
            value: data.backend || '—',
            tone: 'neutral',
            hint: 'docker（本地/单机）· k8s-job（集群原生）',
          },
          {
            key: 'sessions',
            label: '活跃会话',
            value: sessions.length,
            tone: sessions.length > 0 ? 'ok' : 'neutral',
            hint: '一键一会话（runKey 幂等），闲置超 TTL 自动回收',
          },
          {
            key: 'ttl',
            label: '闲置 TTL',
            value: fmtTtl(data.ttl_seconds),
            tone: 'neutral',
            hint: '超时由每分钟 reaper 兜底回收',
          },
        ]}
      />

      {!data.enabled && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          title="沙箱未启用（缺省关闭；执行面走既有路径，零行为变化）"
          description={
            <div>
              <div>在服务配置中启用并重启生效（离线环境需先预热镜像，禁止依赖公网拉取）：</div>
              <pre style={{ background: 'var(--fn-bg-secondary)', padding: 10, borderRadius: 6, fontSize: 12, margin: '8px 0' }}>
                {'sandbox:\n  enabled: true\n  backend: docker\n  image: <预热好的沙箱镜像>\n  ttl: 3600s'}
              </pre>
              <div>启用后注册 platform 内置工具 sandbox_exec（专家需在 tools 授予 platform: [sandbox_exec] 才可用）。</div>
            </div>
          }
        />
      )}

      {probe && (
        <Alert
          type={probe.ok ? 'success' : 'error'}
          showIcon
          closable
          onClose={() => setProbe(null)}
          style={{ marginBottom: 12 }}
          title={probe.ok ? `自检通过（${probe.latency_ms}ms）` : '自检失败'}
          description={
            probe.ok ? (
              <span>探针输出：<span className="mono">{probe.output || '（空）'}</span></span>
            ) : (
              <span>{probe.error || '未知错误'}</span>
            )
          }
        />
      )}

      <Space style={{ marginBottom: 12 }} wrap>
        <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>刷新</Button>
        <Tooltip title={!data.enabled ? '沙箱未启用，无法自检' : '起一次性会话执行 echo 探针并销毁（不残留）'}>
          <Button
            type="primary"
            icon={<SafetyCertificateOutlined />}
            onClick={() => void doProbe()}
            loading={probing}
            disabled={!data.enabled}
          >
            运行自检
          </Button>
        </Tooltip>
        <Tooltip title={!data.enabled ? '沙箱未启用' : '立即回收闲置超 TTL 的会话（后台每分钟兜底一次）'}>
          <Button
            icon={<ThunderboltOutlined />}
            onClick={() => void doReap()}
            loading={reaping}
            disabled={!data.enabled}
          >
            回收闲置会话
          </Button>
        </Tooltip>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          会话销毁/回收立即释放后端容器；自检不会写入活跃会话清单。
        </Typography.Text>
      </Space>

      <Descriptions
        title="沙箱配置（服务端配置只读呈现）"
        size="small"
        bordered
        column={2}
        style={{ marginBottom: 16 }}
      >
        <Descriptions.Item label="镜像">{data.image || '—'}</Descriptions.Item>
        <Descriptions.Item label="后端">{data.backend || '—'}</Descriptions.Item>
        <Descriptions.Item label="工作目录">{data.work_dir || '镜像缺省'}</Descriptions.Item>
        <Descriptions.Item label="闲置 TTL">{fmtTtl(data.ttl_seconds)}</Descriptions.Item>
        {data.backend === 'k8s-job' ? (
          <>
            <Descriptions.Item label="K8s Namespace">{data.k8s_namespace || '（未指定）'}</Descriptions.Item>
            <Descriptions.Item label="ServiceAccount">{data.k8s_service_account || '（未指定）'}</Descriptions.Item>
          </>
        ) : (
          <Descriptions.Item label="Docker Endpoint" span={2}>
            {data.docker_endpoint || '宿主缺省 socket'}
          </Descriptions.Item>
        )}
      </Descriptions>

      <div style={{ marginBottom: 8, fontWeight: 600 }}>活跃会话（{sessions.length}）</div>
      {sessions.length === 0 ? (
        <EmptyState
          title="暂无活跃会话"
          hint={data.enabled ? '会话在首次 sandbox_exec 调用时创建，run 结束或闲置超时回收' : '沙箱未启用'}
        />
      ) : (
        <Table
          size="small"
          rowKey="run_key"
          columns={columns}
          dataSource={sessions}
          pagination={false}
          scroll={{ x: 920 }}
        />
      )}
    </div>
  );
}
