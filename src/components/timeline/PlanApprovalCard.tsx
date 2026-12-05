// 计划卡（批F2）：request_type=plan 审批单分族卡面（QuestionCard 同款分族纪律）。
// 清单=同会话事件窗最新 todo_updated 投影（fix I-1 会话归属闸：跨会话单不误标他会话
// 进度；TodoProgressPanel latestTodos/TodoRows 单源复用，三态同词表；无清单诚实不
// 渲染）。三钮决策替代操作类双钮：「批准并执行」approved+execute=true（引擎
// ExecuteAndVerify）、「仅认可方案」approved+execute=false（FinalizePlanOnly）、
// 「拒绝修订」rejected 不带 execute（备注随决策记录，后端作为修订指令回专家一轮）。
// 部分放行子集（fix I-2）：plan 档引擎读审批行 approved_steps 跳过未选步骤，子集
// 交互与操作卡同源（PartialStepsPicker + stepsToSubmit 归一）。F1 评审 I-1 两击合同
//（后端 TestPlanDecideExecuteL4TwoStrikeContract 成对钉死）：L4 plan 单两个批准向
// 按钮两击均携带各自 execute 值——第二击不带=意图丢弃、引擎回落 plan-only；首击
// 受理后短语保留供二击。403 委派通道走 isErrorCode 机器码分派（批A4/批C6 同口径，
// L4 永不展开）；决策成功回读 getApproval 回写 store（刷新失败不误报，批C6 P2 纪律）。
import { App as AntApp, Badge, Button, Card, Collapse, Input, Select, Space, Tag, Tooltip, Typography } from 'antd';
import { CheckCircleFilled, CaretRightFilled, DesktopOutlined } from '@ant-design/icons';
import { memo, useMemo, useState } from 'react';
import * as approvalsApi from '../../api/approvals';
import { errMsg, isErrorCode } from '../../api/client';
import { useSessionStore } from '../../store/sessionStore';
import type { ApprovalView } from '../../types/api';
import { latestTodos, TodoRows } from '../session/TodoProgressPanel';
import { PlanReportView } from './PlanReportView';
import { PartialStepsPicker } from './PartialStepsPicker';
import { RiskTag } from '../shared/RiskTag';
import { APPROVAL_STATUS_VIEW } from '../shared/StatusTag';
import { requestTypePlain } from '../../utils/vocab';
import { fmtDateTime } from '../../utils/datetime';
import { useNow } from '../../hooks/useNow';
import { parsePlanReport } from '../../utils/planReport';
import { parseApprovedSteps, stepsToSubmit } from '../../utils/approvedSteps';

export const PlanApprovalCard = memo(function PlanApprovalCard({ approval: a, onDecided, readonly = false }: { approval: ApprovalView; onDecided?: (fresh: ApprovalView) => void; readonly?: boolean }) {
  const { message } = AntApp.useApp();
  const upsertApproval = useSessionStore((s) => s.upsertApproval);
  const events = useSessionStore((s) => s.events);
  const session = useSessionStore((s) => s.session);
  const sessionHost = session?.host || '';
  const [phrase, setPhrase] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const l4 = a.risk_level >= 4;
  const pending = a.status === 'pending';
  // 部分放行（批736，批F2 fix I-2 加回）：plan 档引擎 ExecuteAndVerify 照常读审批行
  // approved_steps（plan.go Skip=approvedStepFilter）——勾选子集=按子集执行+其余 SKIPPED。
  // ≥2 步才显示（单步勾选无意义）；解析失败/无步骤=区域隐藏。
  const planSteps = useMemo(() => parsePlanReport(a.plan_report)?.recommendation?.steps ?? [], [a.plan_report]);
  const [selectedSteps, setSelectedSteps] = useState<number[]>([]);
  // 委派（批C6 同口径）：无权决策（APPROVAL_FORBIDDEN）且服务端判定可委派时展开的
  // 内联转交区；L4 永不展开（与 ApprovalCard 同域收紧，误发也不渲染）。
  const [delegateCandidates, setDelegateCandidates] = useState<string[] | null>(null);
  const [delegateTo, setDelegateTo] = useState('');
  // 执行清单投影（批F2 fix I-1 会话归属闸）：事件窗是「当前打开会话」的窗口——审批
  // 中心同 SPA 路由下展开他会话 plan 单时，本会话 todo 不是本单清单，误标即造假。
  // 仅同会话单投影；他会话单诚实不渲染（方案本体在「方案详情」折叠，不缺决策依据）。
  const todos = a.session_id && a.session_id === session?.session_id ? latestTodos(events) : null;
  // 已决回显（批C5）：approved_steps 非空=当时按部分放行决策 ⇒ 青色 Tag 明示实际放行范围
  //（空=全量放行，不渲染；pending 单后端恒空）
  const decidedSteps = parseApprovedSteps(a.approved_steps);
  const now = useNow(pending && !!a.expires_at);
  const remainSec = pending && a.expires_at
    ? Math.max(0, Math.floor((new Date(a.expires_at).getTime() - now) / 1000))
    : null;

  // act 三钮决策管线：approved 两向恒带各自 execute（两击合同），rejected 不带
  //（后端 deny 方向恒受理、静默忽略，不落意图帧）。scope 恒空——计划卡不授会话
  // 免确认档（计划档存在的意义就是逐单人工闸，且系统代批路径 DecideSystem 不落
  // execute 意图帧，授予会静默退化 plan-only，见 F1 报告 Concern 1）。
  // 步骤子集走 C5 单源归一（stepsToSubmit，批F2 fix I-2）：全选/全不勾=undefined
  //（全量放行）；L4 首击不带子集（防旧子集永驻缝隙，util 注释为单源依据）、二击
  // 改选才落库——与非 L4 单击即终局同源同语义，plan 档无需专用门控变体。
  const act = async (decision: 'approved' | 'rejected', execute?: boolean) => {
    setBusy(true);
    try {
      const steps = stepsToSubmit({
        decision,
        l4,
        l4FirstAt: a.l4_first_at,
        selected: selectedSteps,
        total: planSteps.length,
      });
      await approvalsApi.decide(a.approval_id, decision, phrase, note.trim(), '', steps, undefined, execute);
      let fresh: ApprovalView;
      try {
        fresh = await approvalsApi.getApproval(a.approval_id);
      } catch {
        // 决策已生效，仅视图回读失败（批C6 P2 纪律）：不得误报「决策失败」诱发重复决策。
        message.success(decision === 'approved' ? '已批准（视图刷新失败，稍后自动对齐）' : '已驳回（视图刷新失败，稍后自动对齐）');
        return;
      }
      upsertApproval(fresh);
      onDecided?.(fresh); // 宿主列表即时收敛（审批中心行状态不 waits 轮询）
      if (decision === 'approved' && fresh.status === 'pending') {
        // L4 首击受理（意图帧不落——帧语义=approved 终态的执行意图）：短语保留供二击
        message.info('高危方案首次确认已受理：请再次点击同一按钮并携带确认短语，完成二次确认');
      } else {
        setPhrase('');
        setNote('');
        setSelectedSteps([]);
        message.success(
          decision === 'rejected' ? '已驳回' : execute ? '已批准并请求执行' : '已认可方案（不执行）',
        );
      }
    } catch (e) {
      // 委派分派（批C6）：按机器码分派（批A4 isErrorCode），不解析人类文案。
      // data.can_delegate=true ⇒ 内联展开转交区而非只抛错误；L4 维持原错误提示。
      if (isErrorCode(e, 'APPROVAL_FORBIDDEN') && !l4) {
        const d = (e.data ?? null) as { can_delegate?: boolean; candidates?: string[] } | null;
        if (d?.can_delegate && Array.isArray(d.candidates) && d.candidates.length > 0) {
          setDelegateCandidates(d.candidates);
          setDelegateTo('');
          // 不叠加 toast：内联转交区自带警示文案（同 ApprovalCard 纪律）
          return;
        }
      }
      message.error(errMsg(e, '决策失败'));
    } finally {
      setBusy(false);
    }
  };

  // 转交提交（批C6 同口径）：decision='delegate' + delegate_to；恒不带 execute
  //（delegate+execute 互斥 400，后端合同）。成功回读全量视图回写 store。
  const delegate = async () => {
    if (!delegateCandidates || !delegateTo) return;
    setBusy(true);
    try {
      await approvalsApi.decide(a.approval_id, 'delegate', '', note.trim(), '', undefined, delegateTo);
      try {
        const fresh = await approvalsApi.getApproval(a.approval_id);
        upsertApproval(fresh);
        onDecided?.(fresh);
      } catch {
        message.success('已转交（视图刷新失败，稍后自动对齐）');
      }
      setDelegateCandidates(null);
      setDelegateTo('');
      setNote('');
      message.success(`已转交 ${delegateTo} 处理`);
    } catch (e) {
      message.error(errMsg(e, '转交失败'));
    } finally {
      setBusy(false);
    }
  };

  const st = APPROVAL_STATUS_VIEW[a.status] ?? { color: 'default', long: a.status };
  const urgent = remainSec !== null && remainSec < 60;
  const doneCount = todos ? todos.filter((t) => t.status === 'done').length : 0;

  const collapseItems = [
    a.plan_report && {
      key: 'plan',
      label: '方案详情',
      children: <PlanReportView raw={a.plan_report} />,
    },
    // llm_risk_assessment 即 change-control 风控 agent 的 protocol.Report（同 ApprovalCard）
    a.llm_risk_assessment && {
      key: 'assessment',
      label: '风险复核意见',
      children: <PlanReportView raw={a.llm_risk_assessment} />,
    },
  ].filter(Boolean) as { key: string; label: string; children: React.ReactNode }[];

  return (
    <Card size="small" style={{ borderColor: pending ? 'var(--fn-color-warning)' : undefined }}>
      <Space direction="vertical" style={{ width: '100%' }} size={6}>
        <Space wrap size={6}>
          <Badge status={st.color as 'warning'} text={<b>{st.long}</b>} />
          <RiskTag level={a.risk_level} />
          {a.request_type && (
            <Tooltip title={a.request_type}>
              <Tag color="blue" style={{ marginRight: 0 }}>{requestTypePlain(a.request_type)}</Tag>
            </Tooltip>
          )}
          {sessionHost && (
            <Tag icon={<DesktopOutlined />} color="gold" style={{ marginRight: 0 }}>
              将在 {sessionHost} 执行
            </Tag>
          )}
          {/* 批C3/C6：pending 单被委派投影（approval_delegated 帧投影），未委派不渲染 */}
          {a.delegated_to && (
            <Tag color="purple" style={{ marginRight: 0 }}>
              已转交 {a.delegated_to} 待其决策
            </Tag>
          )}
          {!pending && decidedSteps.length > 0 && (
            <Tag color="cyan" style={{ marginRight: 0 }}>
              部分放行：第 {decidedSteps.join('、')} 步
            </Tag>
          )}
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            <Typography.Text copyable={{ tooltips: ['复制审批单号', '已复制'] }} className="mono">
              {a.approval_id}
            </Typography.Text>
            {pending && remainSec !== null && (
              <>
                {' · 截止 '}
                <span style={{ color: urgent ? 'var(--fn-color-danger)' : undefined }}>
                  剩余 {Math.floor(remainSec / 60)}:{String(remainSec % 60).padStart(2, '0')}
                </span>
              </>
            )}
          </Typography.Text>
        </Space>
        {/* 执行清单投影：同会话单取事件窗最新 todo_updated（latestTodos/TodoRows 单源，
            归属闸见上）；跨会话单/无帧时诚实隐藏，不渲染空壳不误标他会话进度。 */}
        {todos && todos.length > 0 && (
          <div
            style={{
              fontSize: 12, padding: '6px 10px 8px',
              background: 'var(--chart-bg)', border: '1px solid var(--border)', borderRadius: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
              <span style={{ fontWeight: 600, color: 'var(--text-strong)' }}>执行清单</span>
              <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                {doneCount}/{todos.length}
              </span>
            </div>
            <TodoRows todos={todos} />
          </div>
        )}
        {pending && l4 && !readonly && (
          <Typography.Text type="warning" style={{ fontSize: 12 }}>
            高危方案需两步确认：输入短语「确认执行 {a.request_type}」，选「批准并执行」或「仅认可方案」点第一次，再点同一按钮生效
          </Typography.Text>
        )}
        {pending && readonly && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            分享视图为只读：审批请在控制台的会话内进行
          </Typography.Text>
        )}
        {pending && !readonly && (
          <>
            <Input.TextArea
              placeholder="备注（可选，随决策记录；拒绝时作为修订指令返回专家）"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              autoSize={{ minRows: 1, maxRows: 3 }}
            />
            {planSteps.length >= 2 && (
              // 批F2 fix I-2：部分放行子集与操作卡同交互（PartialStepsPicker 单源）——
              // plan 档引擎按审批行 approved_steps 跳过未选步骤（plan.go Skip 过滤）
              <PartialStepsPicker steps={planSteps} selected={selectedSteps} onChange={setSelectedSteps} />
            )}
            {l4 && (
              <Input
                placeholder={`确认执行 ${a.request_type}`}
                value={phrase}
                onChange={(e) => setPhrase(e.target.value)}
                style={{ maxWidth: 320 }}
              />
            )}
            {/* 色彩语义与全站对齐：主色=执行意图、默认=轻量认可、红=驳回。两个批准向
                按钮在 L4 下两击均携带各自 execute 值（F1 评审 I-1 两击合同）。 */}
            <Space.Compact style={{ width: '100%' }}>
              <Button type="primary" loading={busy} onClick={() => void act('approved', true)}>
                {l4 ? (a.l4_first_at ? '批准并执行（第二次·需短语）' : '批准并执行（第一次）') : '批准并执行'}
              </Button>
              <Button loading={busy} onClick={() => void act('approved', false)}>
                {l4 ? (a.l4_first_at ? '仅认可方案（第二次·需短语）' : '仅认可方案（第一次）') : '仅认可方案'}
              </Button>
              <Button danger loading={busy} onClick={() => void act('rejected')}>
                拒绝修订
              </Button>
            </Space.Compact>
            {/* 内联转交区（批C6 同口径）：仅 403 APPROVAL_FORBIDDEN 且 data.can_delegate
                展开（由 catch 侧保证）；此处 l4 守卫为渲染面兜底 */}
            {!l4 && delegateCandidates && (
              <div style={{ marginBottom: 8 }}>
                <Typography.Text type="warning" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
                  你无权处理该审批，可转交给下列有权限成员代为批准/驳回：
                </Typography.Text>
                <Space.Compact style={{ width: '100%' }}>
                  <Select
                    placeholder="选择受委派人"
                    value={delegateTo || undefined}
                    onChange={(v) => setDelegateTo(v)}
                    options={delegateCandidates.map((c) => ({ value: c, label: c }))}
                    style={{ minWidth: 160 }}
                  />
                  <Button type="primary" disabled={!delegateTo} loading={busy} onClick={() => void delegate()}>
                    转交审批
                  </Button>
                </Space.Compact>
              </div>
            )}
          </>
        )}
        {!pending && a.decided_by && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {a.decided_by === 'system_policy' ? (
              <Tooltip title={a.decision_note?.includes('session_grant') ? '会话同类授权自动放行（操作者此前批准过同类方案）' : '按会话执行方式自动批准，与人工决策同等留痕'}>
                <Tag color="blue" style={{ marginRight: 4 }}>
                  系统自动批准
                </Tag>
              </Tooltip>
            ) : (
              <>决策人：{a.decided_by}</>
            )}
            {a.decided_at && Number.isNaN(new Date(a.decided_at).getTime())
              ? ''
              : ` · 决策时间：${fmtDateTime(a.decided_at)}`}
            {a.decision_note ? ` · 备注：${a.decision_note}` : ''}
          </Typography.Text>
        )}
        {collapseItems.length > 0 && <Collapse size="small" items={collapseItems} />}
      </Space>
    </Card>
  );
});
