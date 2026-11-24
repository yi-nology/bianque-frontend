// 登录/注册对话框（spec 2026-09-21-identity-isolation-accesslog）：登录态获取与
// 受控注册（邀请码闸门）双 tab；OIDC 实例加挂 SSO 入口（批次九十二，enabled 才渲染
// ——发起走全页 302 非 fetch，成功经 bootstrap ?token= 落库）。
// 品牌头（批次一百六十八）：葫芦标+一句话定位居中压在 tabs 上，首印象与欢迎台同源。
// 批六七八重做：默认白盒+「暂不登录」贴边裁切 → 品牌徽章+居中 tabs+图标输入框
// （large/8px 圆角）+40px 主按钮+分隔线后居中「暂不登录，先随便看看」（不再裁切）。
import { Button, Divider, Form, Input, Modal, Tabs, App as AntApp, Typography } from 'antd';
import { KeyOutlined, LockOutlined, UserOutlined } from '@ant-design/icons';
import { useEffect, useState } from 'react';
import { clientId, errMsg } from '../../api/client';
import { oidcStatus } from '../../api/auth';
import { useAuthStore } from '../../store/authStore';
import { BianqueMark } from '../shared/BianqueMark';

// 输入框统一形态：40px 高、8px 圆角（与主按钮同节奏）。
const INPUT_STYLE = { height: 40, borderRadius: 8 } as const;

// 品牌徽章：品牌色柔底圆角方章 + 葫芦标（替代悬空裸图标）。
function BrandHeader() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, margin: '10px 0 6px' }}>
      <div
        style={{
          width: 56,
          height: 56,
          borderRadius: 16,
          display: 'grid',
          placeItems: 'center',
          background: 'color-mix(in srgb, var(--fn-color-brand) 10%, transparent)',
          border: '1px solid color-mix(in srgb, var(--fn-color-brand) 22%, transparent)',
        }}
      >
        <BianqueMark size={32} plain />
      </div>
      <div style={{ textAlign: 'center' }}>
        <Typography.Title level={4} style={{ margin: 0, letterSpacing: 1 }}>
          登录扁鹊
        </Typography.Title>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          智能运维诊断台 · 提问与管理功能需登录使用
        </Typography.Text>
      </div>
    </div>
  );
}

export function LoginDialog() {
  const { message } = AntApp.useApp();
  const { loginOpen, setLoginOpen, setAnonEscaped, login, register } = useAuthStore();
  const [busy, setBusy] = useState(false);
  const [ssoEnabled, setSsoEnabled] = useState(false);

  // SSO 入口可用性：弹框打开时查一次（实例配置态；未配置即无按钮，本地形态零变化）。
  useEffect(() => {
    if (!loginOpen) return;
    oidcStatus().then((s) => setSsoEnabled(s.enabled)).catch(() => setSsoEnabled(false));
  }, [loginOpen]);

  const onLogin = async (values: { username: string; password: string }) => {
    setBusy(true);
    try {
      await login(values.username, values.password);
      message.success('已登录');
    } catch (e) {
      message.error(errMsg(e, '登录失败'));
    } finally {
      setBusy(false);
    }
  };

  const onRegister = async (values: { username: string; password: string; invite: string }) => {
    setBusy(true);
    try {
      await register(values.username, values.password, values.invite);
      message.success('注册成功，已登录');
    } catch (e) {
      message.error(errMsg(e, '注册失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={loginOpen}
      onCancel={() => {
        setAnonEscaped(true);
        setLoginOpen(false);
      }}
      footer={null}
      width={400}
      destroyOnClose
      title={null}
      centered
      className="login-modal"
    >
      <BrandHeader />
      <Tabs
        centered
        items={[
          {
            key: 'login',
            label: '登录',
            children: (
              <Form layout="vertical" onFinish={onLogin} disabled={busy}>
                <Form.Item name="username" rules={[{ required: true, message: '请输入用户名' }]}>
                  <Input size="large" style={INPUT_STYLE} prefix={<UserOutlined style={{ color: 'var(--text-tertiary, #999)' }} />} placeholder="用户名" autoComplete="username" />
                </Form.Item>
                <Form.Item name="password" rules={[{ required: true, message: '请输入密码' }]}>
                  <Input.Password size="large" style={INPUT_STYLE} prefix={<LockOutlined style={{ color: 'var(--text-tertiary, #999)' }} />} placeholder="密码" autoComplete="current-password" />
                </Form.Item>
                <Form.Item style={{ marginBottom: 4 }}>
                  <Button type="primary" htmlType="submit" block loading={busy} style={{ height: 40, borderRadius: 8 }}>
                    登录
                  </Button>
                </Form.Item>
                {ssoEnabled && (
                  <Form.Item style={{ marginBottom: 4 }}>
                    <Button
                      block
                      onClick={() => {
                        window.location.href = `/api/v1/auth/oidc/login?client_id=${encodeURIComponent(clientId())}`;
                      }}
                    >
                      企业账号登录（SSO）
                    </Button>
                  </Form.Item>
                )}
                <Divider style={{ margin: '12px 0 10px' }} />
                <div style={{ textAlign: 'center' }}>
                  <a
                    onClick={() => {
                      setAnonEscaped(true);
                      setLoginOpen(false);
                    }}
                    style={{ fontSize: 12, color: 'var(--text-tertiary, #999)' }}
                  >
                    暂不登录，先随便看看
                  </a>
                </div>
              </Form>
            ),
          },
          {
            key: 'register',
            label: '注册',
            children: (
              <Form layout="vertical" onFinish={onRegister} disabled={busy}>
                <Form.Item name="username" rules={[{ required: true, message: '请输入用户名' }, { min: 3, max: 32, message: '3-32 个字符' }]}>
                  <Input size="large" style={INPUT_STYLE} prefix={<UserOutlined style={{ color: 'var(--text-tertiary, #999)' }} />} placeholder="用户名（3-32 字符）" autoComplete="username" />
                </Form.Item>
                <Form.Item name="password" rules={[{ required: true, message: '请输入密码' }, { min: 6, message: '至少 6 位' }]}>
                  <Input.Password size="large" style={INPUT_STYLE} prefix={<LockOutlined style={{ color: 'var(--text-tertiary, #999)' }} />} placeholder="密码（至少 6 位）" autoComplete="new-password" />
                </Form.Item>
                <Form.Item name="invite" rules={[{ required: true, message: '请输入邀请码' }]}>
                  <Input size="large" style={INPUT_STYLE} prefix={<KeyOutlined style={{ color: 'var(--text-tertiary, #999)' }} />} placeholder="邀请码（向管理员索取）" />
                </Form.Item>
                <Form.Item style={{ marginBottom: 0 }}>
                  <Button type="primary" htmlType="submit" block loading={busy} style={{ height: 40, borderRadius: 8 }}>
                    注册并登录
                  </Button>
                </Form.Item>
              </Form>
            ),
          },
        ]}
      />
    </Modal>
  );
}
