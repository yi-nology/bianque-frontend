// routesPanes.tsx -- single pane-registry table (M2a, frontend issue #1 G37):
// the page->component mapping collapses from three hand-copied tables
// (routes.ts ROUTES metadata / App.tsx VIEW_PANES / SettingsView ASSET_PANES)
// to TWO single sources: ROUTES (data) + PANES (components). ASSET_PANES and
// VIEW_PANES are deleted; both consumers read PANES[view]. Record exhaustiveness
// keeps the compiler guard: a new ROUTES key missing a pane fails the build.
import { lazy } from 'react';
import type { ComponentType } from 'react';
import { OverviewView } from './components/overview/OverviewView';
import type { AssetView } from './routes';

// Lazy declarations moved verbatim from App.tsx (named exports -> default wrap;
// explicit per-item writes keep named-binding type checks, batch H1 semantics).
const ApprovalsView = lazy(() => import('./components/approvals/ApprovalsView').then((m) => ({ default: m.ApprovalsView })));
const ExpertsView = lazy(() => import('./components/experts/ExpertsView').then((m) => ({ default: m.ExpertsView })));
const SkillsView = lazy(() => import('./components/skills/SkillsView').then((m) => ({ default: m.SkillsView })));
const McpView = lazy(() => import('./components/mcp/McpView').then((m) => ({ default: m.McpView })));
const CredentialsView = lazy(() => import('./components/credentials/CredentialsView').then((m) => ({ default: m.CredentialsView })));
const PluginsView = lazy(() => import('./components/plugins/PluginsView').then((m) => ({ default: m.PluginsView })));
const MyAssetScopeView = lazy(() => import('./components/assetscope/MyAssetScopeView').then((m) => ({ default: m.MyAssetScopeView })));
const WorkflowsView = lazy(() => import('./components/workflows/WorkflowsView').then((m) => ({ default: m.WorkflowsView })));
const SchedulesView = lazy(() => import('./components/automation/SchedulesView').then((m) => ({ default: m.SchedulesView })));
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
const RequirementsView = lazy(() => import('./components/requirements/RequirementsView').then((m) => ({ default: m.RequirementsView })));
const RunnersView = lazy(() => import('./components/runners/RunnersView').then((m) => ({ default: m.RunnersView })));
const SandboxView = lazy(() => import('./components/sandbox/SandboxView').then((m) => ({ default: m.SandboxView })));
const RSIView = lazy(() => import('./components/rsi/RSIView').then((m) => ({ default: m.RSIView })));
const AccessKeysView = lazy(() => import('./components/access/AccessKeysView').then((m) => ({ default: m.AccessKeysView })));
const RunDetailPage = lazy(() => import('./components/workflows/RunDetailPage').then((m) => ({ default: m.RunDetailPage })));

// The single pane table. overview stays static (first-screen path, batch H1).
export const PANES: Record<Exclude<AssetView, 'sessions'>, ComponentType> = {
  overview: OverviewView,
  approvals: ApprovalsView,
  requirements: RequirementsView,
  rundetail: RunDetailPage,
  runners: RunnersView,
  sandbox: SandboxView,
  rsi: RSIView,
  experts: ExpertsView,
  skills: SkillsView,
  mcp: McpView,
  plugins: PluginsView,
  myplugins: MyAssetScopeView,
  im: ImView,
  webhooks: WebhooksView,
  tickets: TicketsView,
  memory: MemoryView,
  extapi: ExtApiView,
  credentials: CredentialsView,
  access: AccessKeysView,
  accesslogs: AccessLogsView,
  auditlogs: AuditLogsView,
  users: UsersView,
  invites: InvitesView,
  teams: TeamsView,
  evals: EvalsView,
  feedback: FeedbackView,
  diagnostics: DiagnosticsView,
  workflows: WorkflowsView,
  schedules: SchedulesView,
  knowledge: KnowledgeView,
  settings: SettingsView,
};
