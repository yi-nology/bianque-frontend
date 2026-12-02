// 扁鹊控制台布局壳（ChatGPT 式）：常驻可折叠左侧栏（导航+会话历史）/ 细顶栏 / 居中内容列。
// 业务状态全部在 store，本文件只做组装与全局副作用（深链、401 回调）。
import { App as AntApp, Button, Layout, Skeleton, Typography } from 'antd';
import { lazy, useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { getApproval } from './api/approvals';
import { setUnauthorizedHandler, errMsg, isErrorCode } from './api/client';
import { handleUnauthorized } from './api/unauthorized';
import { cancelSession } from './api/sessions';
import { useInjectInput } from './hooks/useInjectInput';
import { CommandPalette } from './components/layout/CommandPalette';
import { SideNav } from './components/layout/SideNav';
import { SessionHistory } from './components/layout/SessionList';
import { TopBar } from './components/layout/TopBar';
import { lsGetString, lsSetString } from './utils/localStorage';
import { resolveChatRailDefaultOpen, CHAT_RAIL_WIDE_BREAKPOINT } from './utils/chatRail';
import { Composer } from './components/session/Composer';
import { TargetPendingCard } from './components/session/TargetPendingCard';
import { CreateSessionModal } from './components/session/CreateSessionModal';
import { Welcome } from './components/session/Welcome';
import { SessionHeader } from './components/session/SessionHeader';
import { WorkbenchDock } from './components/workbench/WorkbenchDock';
import { ErrorBoundary } from './components/shared/ErrorBoundary';
import { TableScrollHint } from './components/shared/TableScrollHint';
import { PaneSuspense } from './components/shared/PaneSuspense';
import { ErrorPanel, ErrorPanelActions } from './components/shared/ErrorPanel';
import { BianqueMark } from './components/shared/BianqueMark';
import { isTerminalStatus } from './utils/sessionStatus';
import { LoginDialog } from './components/auth/LoginDialog';
import { OverviewView } from './components/overview/OverviewView';
import { useCreateSessionStore } from './store/createSessionStore';
import { EventTimeline } from './components/timeline/EventTimeline';
import { ShareView } from './components/session/ShareView';
import { useSessionEvents } from './hooks/useSessionEvents';
import { useSessionPolling } from './hooks/useSessionPolling';
import { useSessionStore } from './store/sessionStore';
import { useAuthStore } from './store/authStore';
import { useAssetNav } from './store/assetNavStore';
import type { AssetView } from './store/assetNavStore';

const { Content } = Layout;

// 会话历史栏开合偏好（octop chat history rail 的折叠态存 localStorage）。
const RAIL_KEY = 'bq.console.chatRailOpen';

// ── 页面视图懒加载（批 H1 路由级分包）──
// 23 个页面视图改 React.lazy 动态 import：vite 对每个动态入口自动拆独立 chunk，
// 首屏 index chunk 不再背全站页面代码，页面 JS 随首次导航按需拉取（等待窗口由
// PaneSuspense 骨架态兜住，见 VIEW_PANES）。OverviewView 是首屏路径（侧栏「总览」
// 直达，brief 口径）保持静态；会话主面（EventTimeline/Composer/Welcome/SessionHeader）、
// LoginDialog 与 ShareView 同理不拆。视图全是具名导出 ⇒ 逐项 .then 包一层 default
// （React.lazy 的 import() 契约）；显式逐项写而不做通用包装器——保住具名绑定的
// 类型检查与 tree-shaking 语义，漏写/写错导出名直接编译失败。
const ApprovalsView = lazy(() => import('./components/approvals/ApprovalsView').then((m) => ({ default: m.ApprovalsView })));
const ExpertsView = lazy(() => import('./components/experts/ExpertsView').then((m) => ({ default: m.ExpertsView })));
const SkillsView = lazy(() => import('./components/skills/SkillsView').then((m) => ({ default: m.SkillsView })));
const McpView = lazy(() => import('./components/mcp/McpView').then((m) => ({ default: m.McpView })));
const CredentialsView = lazy(() => import('./components/credentials/CredentialsView').then((m) => ({ default: m.CredentialsView })));
const PluginsView = lazy(() => import('./components/plugins/PluginsView').then((m) => ({ default: m.PluginsView })));
const MyAssetScopeView = lazy(() => import('./components/assetscope/MyAssetScopeView').then((m) => ({ default: m.MyAssetScopeView })));
const WorkflowsView = lazy(() => import('./components/workflows/WorkflowsView').then((m) => ({ default: m.WorkflowsView })));
const MemoryView = lazy(() => import('./components/memory/MemoryView').then((m) => ({ default: m.MemoryView })));
const ExtApiView = lazy(() => import('./components/admin/ExtApiView').then((m) => ({ default: m.ExtApiView })));
const ImView = lazy(() => import('./components/im/ImView').then((m) => ({ default: m.ImView })));
const WebhooksView = lazy(() => import('./components/admin/WebhooksView').then((m) => ({ default: m.WebhooksView })));
const TicketsView = lazy(() => import('./components/admin/TicketsView').then((m) => ({ default: m.TicketsView })));
const KnowledgeView = lazy(() => import('./components/knowledge/KnowledgeView').then((m) => ({ default: m.KnowledgeView })));
const SettingsView = lazy(() => import('./components/settings/SettingsView').then((m) => ({ default: m.SettingsView })));
const AccessLogsView = lazy(() => import('./components/admin/AccessLogsView').then((m) => ({ default: m.AccessLogsView })));
const AuditLogsView = lazy(() => import('./components/admin/AuditLogsView').then((m) => ({ default: m.AuditLogsView })));
const DiagnosticsView = lazy(() => import('./components/admin/DiagnosticsView').then((m) => ({ default: m.DiagnosticsView })));
const UsersView = lazy(() => import('./components/admin/UsersView').then((m) => ({ default: m.UsersView })));
const InvitesView = lazy(() => import('./components/admin/InvitesView').then((m) => ({ default: m.InvitesView })));
const TeamsView = lazy(() => import('./components/admin/TeamsView').then((m) => ({ default: m.TeamsView })));
const EvalsView = lazy(() => import('./components/admin/EvalsView').then((m) => ({ default: m.EvalsView })));
const FeedbackView = lazy(() => import('./components/admin/FeedbackView').then((m) => ({ default: m.FeedbackView })));

// 页面映射表：key 来自 routes.ts 注册表，Record 穷尽性由编译器保证——
// ROUTES 新增页面而此处漏配会直接编译失败。每项包 PaneSuspense（批 H1）：懒视图
// chunk 抵达前的窗口出骨架态，静态视图（overview）直穿无副作用。
// 批次一百二十五：设置组资产键（experts/credentials/…）在 assetNavStore 统一翻译为
// #/settings?tab=<key> 后不再落进本表渲染（SettingsView 内嵌 ASSET_PANES 承接）；
// 条目保留仅为 Record 穷尽性（React 元素描述符，不挂载零成本；批 H1 起懒条目连
// 对应 chunk 都不进首屏、不渲染不下载）。
const VIEW_PANES: Record<Exclude<AssetView, 'sessions'>, ReactNode> = {
  overview: <PaneSuspense><OverviewView /></PaneSuspense>,
  approvals: <PaneSuspense><ApprovalsView /></PaneSuspense>,
  experts: <PaneSuspense><ExpertsView /></PaneSuspense>,
  skills: <PaneSuspense><SkillsView /></PaneSuspense>,
  mcp: <PaneSuspense><McpView /></PaneSuspense>,
  credentials: <PaneSuspense><CredentialsView /></PaneSuspense>,
  plugins: <PaneSuspense><PluginsView /></PaneSuspense>,
  myplugins: <PaneSuspense><MyAssetScopeView /></PaneSuspense>,
  workflows: <PaneSuspense><WorkflowsView /></PaneSuspense>,
  memory: <PaneSuspense><MemoryView /></PaneSuspense>,
  extapi: <PaneSuspense><ExtApiView /></PaneSuspense>,
  im: <PaneSuspense><ImView /></PaneSuspense>,
  webhooks: <PaneSuspense><WebhooksView /></PaneSuspense>,
  tickets: <PaneSuspense><TicketsView /></PaneSuspense>,
  knowledge: <PaneSuspense><KnowledgeView /></PaneSuspense>,
  settings: <PaneSuspense><SettingsView /></PaneSuspense>,
  accesslogs: <PaneSuspense><AccessLogsView /></PaneSuspense>,
  auditlogs: <PaneSuspense><AuditLogsView /></PaneSuspense>,
  diagnostics: <PaneSuspense><DiagnosticsView /></PaneSuspense>,
  users: <PaneSuspense><UsersView /></PaneSuspense>,
  invites: <PaneSuspense><InvitesView /></PaneSuspense>,
  teams: <PaneSuspense><TeamsView /></PaneSuspense>,
  evals: <PaneSuspense><EvalsView /></PaneSuspense>,
  feedback: <PaneSuspense><FeedbackView /></PaneSuspense>,
};

export default function App() {
  const { message } = AntApp.useApp();
  const selectedId = useSessionStore((s) => s.selectedId);
  const session = useSessionStore((s) => s.session);
  const connected = useSessionStore((s) => s.connected);
  const detailError = useSessionStore((s) => s.detailError);
  const retryDetail = useSessionStore((s) => s.retryDetail);
  const selectSession = useSessionStore((s) => s.selectSession);
  const refreshSessions = useSessionStore((s) => s.refreshSessions);
  // 资产页视图全局化（血缘跳转对侧需跨组件切页：navigate(view, focus?)）
  const view = useAssetNav((s) => s.view);
  const navigate = useAssetNav((s) => s.navigate);
  const openWelcome = useAssetNav((s) => s.openWelcome);
  // 新建会话弹窗全局化（二百一十三起只剩「显式绑定」入口复用：欢迎台「更多选项」
  // 高级表单 + 工作台内置流 compose 卡；发起类入口走 assetNav.openWelcome 空态直发）
  const createOpen = useCreateSessionStore((s) => s.open);
  const openCreate = useCreateSessionStore((s) => s.openWith);
  const closeCreate = useCreateSessionStore((s) => s.close);
  // 只读分享路由（#/share/<token>）：优先于常规壳渲染
  const [shareToken, setShareToken] = useState<string | null>(() => {
    const m = window.location.hash.match(/^#\/share\/([A-Za-z0-9]+)$/);
    return m ? m[1] : null;
  });
  useEffect(() => {
    const read = () => {
      const m = window.location.hash.match(/^#\/share\/([A-Za-z0-9]+)$/);
      setShareToken(m ? m[1] : null);
    };
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  useSessionEvents(selectedId);
  const { refresh } = useSessionPolling();

  // 401 全局解耦：任意请求未鉴权时弹登录框（闩语义与回归见 api/unauthorized.ts）。
  useEffect(() => {
    setUnauthorizedHandler(handleUnauthorized);
  }, []);

  // 身份面 bootstrap（spec 2026-09-21）：恢复登录态/匿名身份与剩余额度可视。
  const authBootstrap = useAuthStore((s) => s.bootstrap);
  const anonymous = useAuthStore((s) => s.role === 'anonymous');
  const setLoginOpen = useAuthStore((s) => s.setLoginOpen);
  useEffect(() => {
    void authBootstrap();
  }, [authBootstrap]);

  // IM 卡片决策回链（#approval=<id>）与自动化终态推送回链（#session=<id>）：
  // 挂载时处理一次（整页打开深链），并监听 hashchange——SPA 已开标签里点 IM 卡只是
  // 同文档 hash 变化（不重载、effect 不重跑），必须在监听里落地；清 hash 用
  // replaceState（不触发 hashchange，无回环）；page 路由键（#/xxx）不带 =，
  // 与深链参数互不误配。
  useEffect(() => {
    const handleDeepLink = () => {
      const raw = window.location.hash;
      // 会话路径深链（批次二百追加二，#/sessions/<id>，openSession 写入）：保留在地址栏
      // ——刷新/分享/收藏带会话定位；旧 #approval=/#session= 形态仍一次性回链后清 hash。
      const pm = raw.match(/^#\/sessions\/([A-Za-z0-9_-]+)$/);
      const am = raw.match(/approval=([A-Za-z0-9_-]+)/);
      const sm = raw.match(/session=([A-Za-z0-9_-]+)/);
      if (pm) {
        selectSession(pm[1]);
        if (useAssetNav.getState().view !== 'sessions') navigate('sessions');
        return;
      }
      if (!am && !sm) return;
      history.replaceState(null, '', window.location.pathname);
      const land = (sessionId?: string) => {
        if (!sessionId) return;
        selectSession(sessionId);
        if (useAssetNav.getState().view !== 'sessions') navigate('sessions');
      };
      if (am) {
        getApproval(am[1])
          .then((a) => land(a.session_id))
          .catch(() => {});
      } else if (sm) {
        land(sm[1]);
      }
    };
    handleDeepLink();
    window.addEventListener('hashchange', handleDeepLink);
    return () => window.removeEventListener('hashchange', handleDeepLink);
  }, [selectSession, navigate]);

  // 返回 false = 注入失败（Composer 据此保留输入原文，长描述不丢）。注入+反馈
  // 通道下沉 useInjectInput 单源（批三百：用户消息「重新生成」一键重问同用）。
  // 批E1：注入受理成功即刷新排队面——运行中排队路径的气泡与位次当场可见，不等
  // turn_ended 边沿才出现；终态重开路径队列恒空，刷新是无害对齐。
  const inject = useInjectInput();
  const loadQueue = useSessionStore((s) => s.loadQueue);
  const submitInput = (text: string, takeover = false, fileIds: string[] = []): Promise<boolean> => {
    if (!selectedId) return Promise.resolve(false);
    return inject(selectedId, text, { takeover, fileIds }).then((ok) => {
      if (ok) void loadQueue(selectedId);
      return ok;
    });
  };

  const stopSession = async (): Promise<void> => {
    if (!selectedId) return;
    try {
      const r = await cancelSession(selectedId);
      // accepted=true = 他副本编排中，取消控制事件已受理异步生效（P2-1）——终态由
      // 执行副本收尾迁移，SSE/轮询自然收敛。批A4：后端 CANCEL_ACCEPTED 是 code=0
      // 成功信封（data.accepted=true，message 已改 "accepted"）——按 data 字段分派，
      // 不依赖 message 文案。
      message.success(r.accepted ? '停止已受理（他副本编排中，正在转发取消）' : '已停止当前编排');
    } catch (e) {
      // 批A4 防御面：受理分支若以错误信封形态到达（error_code=CANCEL_ACCEPTED，
      // 如旧后端版本），同样是受理而非失败——按机器码分派走 info，不弹错误 toast。
      if (isErrorCode(e, 'CANCEL_ACCEPTED')) {
        message.info('停止已受理（他副本编排中，正在转发取消）');
        return;
      }
      message.error(errMsg(e, '停止失败'));
    }
  };

  // 中断回填让位提示（批E2）：取消/失败终态回填时若输入框已有非空草稿，store 不覆盖
  // 只 bump inputKeptTick——此处按值变化边沿弹「已保留你的输入」（store 不持 toast 纪律，
  // reconnectTick 同款 tick 先例；tick 只增不减、不随会话切换重置，故用 ref 锁边沿）。
  const inputKeptTick = useSessionStore((s) => s.inputKeptTick);
  const keptTickRef = useRef(inputKeptTick);
  useEffect(() => {
    if (inputKeptTick === keptTickRef.current) return;
    keptTickRef.current = inputKeptTick;
    message.info('已保留你的输入');
  }, [inputKeptTick, message]);

  // 会话历史栏开合（octop chat history rail：独立成第二竖栏，主侧栏「会话」项右侧的
  // ⇄ 开关控制）。初值按 octop resolveChatSidebarDefaultOpen 同款口径：显式偏好优先，
  // 无偏好时只有宽视口（≥1200px）才默认展开。
  // ⚠️ 默认展开的代价是实测过的：1024px 视口下侧栏(220)+历史栏(280)把主区压到 524px
  // ⇒ 会话头动作区整排溢出屏外 ⇒「大脑」按钮既看不见也点不到（2026-10-22 实弹）。
  // 窄视口因此默认收起（列表仍是独立栏，⇄ 随时可开）——这正是 octop 的解法。
  const [railOpen, setRailOpen] = useState(() =>
    resolveChatRailDefaultOpen(
      lsGetString(RAIL_KEY),
      typeof window === 'undefined' ? 0 : window.innerWidth,
    ),
  );
  const toggleRail = useCallback(() => {
    setRailOpen((v) => {
      lsSetString(RAIL_KEY, v ? '0' : '1');
      return !v;
    });
  }, []);

  // 窄视口自动收起历史栏（批次四百七十）：初值只在**首挂载**算一次 ⇒ 「先在宽屏
  // 打开、再把窗口缩小」时历史栏保持展开（实弹：1440→1024 后 rail 仍占 280px）
  // ⇒ 主区被压到 657px ⇒ 会话内容轨只剩 481px（报告卡这类宽内容被挤窄）。
  // ⇒ 视口跨过断点下沿时自动收起。
  // ⚠️ **不写 localStorage**：这是「响应式保护」而非用户偏好——用户显式开的偏好
  //    必须保留（否则他下次打开窗口时历史栏又是收起的，违背显式偏好优先的语义）；
  //    只在本次会话内让位，且他随时可用 ⇄ 再打开。
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${CHAT_RAIL_WIDE_BREAKPOINT - 1}px)`);
    const apply = () => {
      if (mq.matches) setRailOpen(false);
    };
    apply(); // 首挂载即按当前视口校正一次（初值已算过，这里只兜「挂载即窄屏」）
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) setRailOpen(false);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  if (shareToken) {
    return <ShareView token={shareToken} />;
  }

  return (
    <Layout style={{ height: '100vh' }}>
      <CommandPalette />
      <SideNav
        view={view}
        onNavigate={(v) => navigate(v)}
        onCreate={() => openWelcome()}
        onToggleRail={toggleRail}
        railOpen={railOpen}
      />
      {/* 会话历史栏（octop chat history rail 形态）**在所有页面都渲染**：扁鹊的会话历史
          是全视图入口（批次一百二十三），而 octop 的应用导航 rail 在所有页面长得**一样**
          ⇒ 侧栏只留纯导航、会话历史独立成第二列 ⇒ 两个页面结构完全一致
          （此前会话页没有历史栏、其它页历史栏在侧栏里 ⇒ 同一套导航项一个贴顶一个沉底）。 */}
      {railOpen && (
        <aside className="chat-rail" aria-label="会话历史">
          <div className="side-history">
            <SessionHistory refresh={refresh} />
          </div>
        </aside>
      )}
      <Layout>
        <Content style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          {/* 横向滚动提示（批次四百七十二）：统一包在**内容区根**⇒ 覆盖所有页面的表格
              （总览/审批/工作流/知识/设置各资产段…），而不是逐页挂（会漏、新页又忘）。
              ⚠️ 设置页的 .settings-embed 内不再单独包（否则嵌套两层）。 */}
          <TableScrollHint>
            {view !== 'sessions' ? (
              <>
                <TopBar view={view} showDisconnect={!connected && !!selectedId} />
                {VIEW_PANES[view]}
              </>
            ) : !selectedId ? (
            /* octop 对标：空态欢迎页不挂标题行（octop WelcomeScreen 占满 chatMain，
               标题/副标题在欢迎区自身）——旧形态是一条 57px 细顶栏 + 居中欢迎盒。 */
            <Welcome
              onCreated={(id) => {
                refreshSessions();
                selectSession(id);
                message.success('已发起，正在分诊');
              }}
              onAdvanced={() => openCreate()}
            />
          ) : !session ? (
            <div style={{ flex: 1, display: 'grid', placeItems: 'center', padding: 24 }}>
              {detailError ? (
                /* octop 对标：失败面独立成框（errorMessageBox 形态）——此前是裸 Empty，
                   与会话内其它失败面形态不一致 ⇒ 运维看失败时没有统一心智模型。
                   匿名态特判（批673）：钳制 401 是语义性失败（会话按 creator 过滤），
                   「服务不可达」是误导——登录引导替代重试按钮。 */
                <div style={{ width: 'min(560px, 100%)' }}>
                  {anonymous ? (
                    /* 批六七八：裸文本+按钮的匿名深链空态升级为品牌空态（徽章+标题+说明+登录钮），
                       与登录弹窗同源——此前干巴巴两行字悬在页面中央像报错。 */
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: 24 }}>
                      <div
                        style={{
                          width: 64,
                          height: 64,
                          borderRadius: 18,
                          display: 'grid',
                          placeItems: 'center',
                          background: 'color-mix(in srgb, var(--fn-color-brand) 10%, transparent)',
                          border: '1px solid color-mix(in srgb, var(--fn-color-brand) 22%, transparent)',
                        }}
                      >
                        <BianqueMark size={36} plain />
                      </div>
                      <Typography.Title level={4} style={{ margin: 0 }}>
                        登录后可见
                      </Typography.Title>
                      <Typography.Text type="secondary" style={{ textAlign: 'center', maxWidth: 360 }}>
                        会话内容按登录身份隔离，提问与管理功能需登录后使用
                      </Typography.Text>
                      <Button type="primary" onClick={() => setLoginOpen(true)} style={{ height: 38, borderRadius: 8, minWidth: 140 }}>
                        登录扁鹊
                      </Button>
                    </div>
                  ) : (
                    <ErrorPanel
                      title="会话详情加载失败"
                      detail="服务不可达，或会话已被删除。"
                      tags={[{ key: 'session_id', value: selectedId ?? '—' }]}
                      actions={<ErrorPanelActions onRetry={() => retryDetail()} />}
                    />
                  )}
                </div>
              ) : (
                // 加载骨架屏（批三百，octop 对标）：会话形状的占位（头行+对话行+输入条）
                // 替代心电插画+单行「加载会话详情…」——等待期给「将要出现什么」而非空态插画。
                <div
                  aria-label="加载会话详情"
                  style={{ width: 'min(760px, 92%)', paddingTop: 28, display: 'flex', flexDirection: 'column', gap: 14 }}
                >
                  <Skeleton.Avatar active size="small" />
                  <Skeleton active title={false} paragraph={{ rows: 1, width: '46%' }} />
                  <Skeleton active title={false} paragraph={{ rows: 2, width: ['72%', '56%'] }} />
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <Skeleton.Input active style={{ width: '42%' }} />
                  </div>
                  <Skeleton.Input active block style={{ height: 44, borderRadius: 10 }} />
                </div>
              )}
            </div>
          ) : (
            <WorkbenchDock sessionId={session.session_id}>
              <SessionHeader session={session} />
              <TargetPendingCard session={session} />
              <ErrorBoundary>
                <EventTimeline />
              </ErrorBoundary>
              <Composer
                sessionID={session.session_id}
                session={session}
                convMode={(session.conv_mode ?? 'auto') as 'auto' | 'quick' | 'deep' | 'general' | 'explore'}
                policyMode={session.policy_mode}
                terminal={isTerminalStatus(session.status)}
                running={session.status === 'running'}
                targetPending={session.target_pending ?? false}
                onSubmit={(t, fids) => void submitInput(t, false, fids)}
                onTakeover={(t, fids) => void submitInput(t, true, fids)}
                onStop={() => void stopSession()}
              />
            </WorkbenchDock>
          )}
          </TableScrollHint>
        </Content>
      </Layout>

      <LoginDialog />
      <CreateSessionModal
        open={createOpen}
        onClose={closeCreate}
        onCreated={(id) => {
          refreshSessions();
          selectSession(id);
          message.success('已发起，正在分诊');
        }}
      />
    </Layout>
  );
}
