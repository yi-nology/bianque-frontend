// 扁鹊控制台布局壳（ChatGPT 式）：常驻可折叠左侧栏（导航+会话历史）/ 细顶栏 / 居中内容列。
// 业务状态全部在 store，本文件只做组装与全局副作用（深链、401 回调）。
import { App as AntApp, Button, Layout, Skeleton, Typography } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getApproval } from './api/approvals';
import { setUnauthorizedHandler } from './api/client';
import { handleUnauthorized } from './api/unauthorized';
import { CommandPalette } from './components/layout/CommandPalette';
import { SideNav } from './components/layout/SideNav';
import { SessionHistory } from './components/layout/SessionList';
import { SessionView } from './components/session/SessionView';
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
import { PANES } from './routesPanes';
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
      // 运行详情深链（#/runs/<session_id>，LoopForge #/runs/:runId 对齐）：运行详情
      // 抽屉底层就是会话，落到会话时间线即可（URL 保留分享形态，不强行改回 /sessions）。
      const rm = raw.match(/^#\/runs\/([A-Za-z0-9_-]+)$/);
      const am = raw.match(/approval=([A-Za-z0-9_-]+)/);
      const sm = raw.match(/session=([A-Za-z0-9_-]+)/);
      if (pm || rm) {
        selectSession((pm ?? rm)![1]);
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

  const Pane = PANES[view as Exclude<AssetView, 'sessions'>];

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
                <PaneSuspense><Pane /></PaneSuspense>
              </>
            ) : (
              <SessionView />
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
