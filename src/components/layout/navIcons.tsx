// 导航图标单源（批次一百二十五）：SideNav 工作台组与 SettingsView 资产段菜单共用，
// 免两处字面量副本漂移。key=routes.ts 的 AssetView。
import {
  ApartmentOutlined,
  ProfileOutlined,
  ApiOutlined,
  AppstoreOutlined,
  AuditOutlined,
  BlockOutlined,
  BookOutlined,
  ClusterOutlined,
  CloudServerOutlined,
  CodeSandboxOutlined,
  ClockCircleOutlined,
  CommentOutlined,
  CustomerServiceOutlined,
  DatabaseOutlined,
  DeploymentUnitOutlined,
  ExclamationCircleOutlined,
  ExperimentOutlined,
  FileProtectOutlined,
  FileSearchOutlined,
  GiftOutlined,
  GroupOutlined,
  HistoryOutlined,
  KeyOutlined,
  MessageOutlined,
  SettingOutlined,
  SlidersOutlined,
  SolutionOutlined,
  TeamOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { ReactNode } from 'react';
import type { AssetView } from '../../routes';

// 批六五十一穷尽化钉：NAV_ICONS 此前是 Record<string, ReactNode>——非穷尽 Record
// 漏补不报错（批五百五十六 C 注释自认此坑），myplugins 漏补图标在设置菜单里裸奔
// 两轮（用户截图指认实弹）。⇒ key 集=AssetView 联合（routes 单源），漏补=编译错。
// sessions/settings 不是 AssetView 但 SideNav 也用——并集类型一并钉住。
export const NAV_ICONS: Record<AssetView | 'sessions' | 'settings', ReactNode> = {
  overview: <AppstoreOutlined />,
  requirements: <ProfileOutlined />, // M2c 需求台账（workbench 组第五项前插）
  sessions: <MessageOutlined />,
  // 审批项此前用 Filled（整枚实心圆）——侧栏九个图标里唯一的实心件，与其余
  // Outlined 线框图标并排时像素材库拼凑（批次五百零五视觉走查在案）；待审批
  // 数量已由 nav-item 上的 Badge 徽标承担强调职责，图标本身回归线框族。
  approvals: <ExclamationCircleOutlined />,
  workflows: <ApartmentOutlined />,
  schedules: <ClockCircleOutlined />,
  knowledge: <BookOutlined />,
  rundetail: <HistoryOutlined />, // P3 独立运行详情页（HIDDEN_NAV 非菜单项，图标仅满足穷尽 Record）
  experts: <TeamOutlined />,
  skills: <ThunderboltOutlined />,
  mcp: <ClusterOutlined />,
  plugins: <BlockOutlined />,
  // 我的插件（批六百二十六按账号启停·只做减法）：SlidersOutlined 调节滑杆语义
  // ——个人维度收窄平台天花板，与「插件市场」平台视角区分。
  myplugins: <SlidersOutlined />,
  memory: <DatabaseOutlined />,
  extapi: <CloudServerOutlined />,
  im: <CustomerServiceOutlined />,
  webhooks: <ApiOutlined />,
  tickets: <ApiOutlined />,
  credentials: <KeyOutlined />,
  access: <KeyOutlined />, // 0.14.0 个人访问密钥（与凭证同族图标）
  accesslogs: <AuditOutlined />,
  auditlogs: <FileProtectOutlined />,
  users: <SolutionOutlined />,
  invites: <GiftOutlined />,
  teams: <GroupOutlined />,
  evals: <ExperimentOutlined />,
  // 反馈页（批次五百五十六 C）：NAV_ICONS 是非穷尽 Record ⇒ 漏补不报错，
  // 但设置段菜单项会**无图标**（其余资产段都有）⇒ 补齐。
  feedback: <CommentOutlined />,
  diagnostics: <FileSearchOutlined />,
  runners: <DeploymentUnitOutlined />,
  sandbox: <CodeSandboxOutlined />, // LoopForge 沙箱管理对齐（状态/自检/会话回收）
  rsi: <ExperimentOutlined />, // M5-C2 改进任务（生命周期：问题→验证→发布/回滚）
  settings: <SettingOutlined />,
};
