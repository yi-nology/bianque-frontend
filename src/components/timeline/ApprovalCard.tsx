// 审批卡入口（批F2 起 request_type 分族分派）：plan 走计划卡三钮（PlanApprovalCard，
// 批准并执行/仅认可方案/拒绝修订），其余操作类审批由 OperationApprovalCard 承载
//（批准/驳回 + L4 双确认短语 + 截止倒计时 + 方案详情结构化渲染）。分派在卡内而非
// timelineItems，审批中心（ApprovalsView）与时间线两宿主免费同享。
// 决策成功后拉全量视图回写 store；L4 首次批准仍 pending 时提示二次确认。
// 批C6：403 APPROVAL_FORBIDDEN 且服务端判定可委派 ⇒ 内联展开转交区（isErrorCode
// 机器码分派，批A4），提交 decision='delegate' 后回读 getApproval 刷新 + delegated_to 徽标。
import { App as AntApp, Badge, Button, Card, Collapse, Input, Modal, Radio, Select, Space, Tag, Tooltip, Typography } from 'antd';
import { fmtDateTime } from '../../utils/datetime';
import { DesktopOutlined } from '@ant-design/icons';
import { memo, useMemo, useState } from 'react';
import * as approvalsApi from '../../api/approvals';
import { listSessionChainNodes } from '../../api/sessions';
import { errMsg, isErrorCode } from '../../api/client';
import { useSessionStore } from '../../store/sessionStore';
import type { ApprovalView, ChainNodeTargetView } from '../../types/api';
import { PlanApprovalCard } from './PlanApprovalCard';
import { PlanReportView } from './PlanReportView';
import { RiskTag } from '../shared/RiskTag';
import { APPROVAL_STATUS_VIEW } from '../shared/StatusTag';
import { requestTypePlain } from '../../utils/vocab';
import { FeedbackBlock } from '../shared/FeedbackBlock';
import { parsePlanReport } from '../../utils/planReport';
import { PartialStepsPicker } from './PartialStepsPicker';
import { parseApprovedSteps, stepsToSubmit } from '../../utils/approvedSteps';
import { useNow } from '../../hooks/useNow';

interface ApprovalCardProps {
  approval: ApprovalView;
  onDecided?: (fresh: ApprovalView) => void;
  readonly?: boolean;
}

function useCountdown(expiresAt: string, active: boolean): number | null {
  const now = useNow(active && !!expiresAt);
  if (!expiresAt) return null;
  const remain = (new Date(expiresAt).getTime() - now) / 1000;
  return Number.isFinite(remain) ? Math.max(0, Math.floor(remain)) : null;
}

// 操作类审批卡本体（批F2 前的 ApprovalCard 全量管线，零行为改动）：部分放行、
// 会话授权三档、L4 双确认、委派转交全留此处；plan 单已分派 PlanApprovalCard。
const OperationApprovalCard = memo(function OperationApprovalCard({ approval: a, onDecided, readonly = false }: ApprovalCardProps) {
  const { message } = AntApp.useApp();
  const upsertApproval = useSessionStore((s) => s.upsertApproval);
  const sessionHost = useSessionStore((s) => s.session?.host || '');
  const [phrase, setPhrase] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  // 会话授权三档（批次五十一同类 + 批次八十一全放行，对标 Octop HITL）：ask=每次
  // 确认（缺省）/ same=本会话同类不再确认 / all=本会话全部放行；L4 永不授予（隐藏选择）。
  const [grantMode, setGrantMode] = useState<'ask' | 'same' | 'all'>('ask');
  const l4 = a.risk_level >= 4;
  const pending = a.status === 'pending';
  // 部分放行（批736）：勾选步骤子集 ⇒ decide 带 approved_steps（未勾选=全量放行，
  // 现状语义零破坏）。≥2 步才显示（单步勾选无意义）；解析失败/无步骤=区域隐藏。
  const planSteps = useMemo(() => parsePlanReport(a.plan_report)?.recommendation?.steps ?? [], [a.plan_report]);
  const [selectedSteps, setSelectedSteps] = useState<number[]>([]);
  // 已决回显（批C5）：approved_steps 非空=当时按部分放行决策 ⇒ 青色 Tag 明示实际放行范围
  // （空=全量放行，不渲染；pending 单后端恒空）
  const decidedSteps = parseApprovedSteps(a.approved_steps);
  const remainSec = useCountdown(a.expires_at, pending);
  // 委派（批C6）：无权决策（APPROVAL_FORBIDDEN）且服务端判定可委派时展开的内联转交区。
  // candidates 来自 403 响应 data（后端按 PermApprovalDecide 持有者筛出）；L4 永不展开
  //（委派校验链「非 L4」的后端域钳制在前端同域收紧，误发也不渲染）。
  const [delegateCandidates, setDelegateCandidates] = useState<string[] | null>(null);
  const [delegateTo, setDelegateTo] = useState('');

  const act = async (decision: 'approved' | 'rejected') => {
    setBusy(true);
    try {
      const scope = decision === 'approved' && !l4 && grantMode !== 'ask' ? (grantMode === 'same' ? 'session_same' : 'session_all') : '';
      // 批C5：提交走单源归一——全选/全不选回落 undefined（=全量放行 wire 缺省语义）；
      // L4 双确认门控（fix I-1）：首击不带子集、二击（l4_first_at 在场）改选才生效落库
      const steps = stepsToSubmit({
        decision,
        l4,
        l4FirstAt: a.l4_first_at,
        selected: selectedSteps,
        total: planSteps.length,
      });
      await approvalsApi.decide(a.approval_id, decision, phrase, note.trim(), scope, steps);
      let fresh: ApprovalView;
      try {
        fresh = await approvalsApi.getApproval(a.approval_id);
      } catch {
        // 决策已生效，仅视图回读失败（评审 P2）：不得误报「决策失败」诱发重复决策。
        message.success(decision === 'approved' ? '已批准（视图刷新失败，稍后自动对齐）' : '已驳回（视图刷新失败，稍后自动对齐）');
        return;
      }
      upsertApproval(fresh);
      onDecided?.(fresh); // 宿主列表即时收敛（审批中心行状态不 waits 轮询）
      if (decision === 'approved' && fresh.status === 'pending') {
        message.info('L4 首次确认已受理：请再次点击批准并携带确认短语，完成二次确认');
      } else {
        setPhrase('');
        setNote('');
        setGrantMode('ask');
        setSelectedSteps([]);
        message.success(decision === 'approved' ? '已批准' : '已驳回');
      }
    } catch (e) {
      // 委派分派（批C6）：按机器码分派（批A4 isErrorCode），不解析人类文案。
      // data.can_delegate=true ⇒ 内联展开转交区而非只抛错误（可行动错误面）；
      // 不可委派（can_delegate=false/candidates 空/L4）维持原错误提示。
      if (isErrorCode(e, 'APPROVAL_FORBIDDEN') && !l4) {
        const d = (e.data ?? null) as { can_delegate?: boolean; candidates?: string[] } | null;
        if (d?.can_delegate && Array.isArray(d.candidates) && d.candidates.length > 0) {
          setDelegateCandidates(d.candidates);
          setDelegateTo('');
          // 不再叠加 toast：内联转交区自带警示文案（可行动面即展开区，重复弹窗是噪音）
          return;
        }
      }
      message.error(errMsg(e, '决策失败'));
    } finally {
      setBusy(false);
    }
  };

  // ── 退回重跑（#26，仅链内人工闸门 chain_gate）──
  // 目标候选=会话已执行 chain_node（最近状态）；驳回当前闸门并以选中节点为起点续跑
  // （后端复用上游已完成节点产物）。权限面与 reject 同链（同一 decide 端点）。
  const [reworkOpen, setReworkOpen] = useState(false);
  const [reworkTargets, setReworkTargets] = useState<ChainNodeTargetView[] | null>(null);
  const [reworkTarget, setReworkTarget] = useState('');
  const [reworkNote, setReworkNote] = useState('');
  const [reworkBusy, setReworkBusy] = useState(false);
  const canRework = pending && !readonly && a.request_type === 'chain_gate' && !!a.session_id;
  const openRework = async (): Promise<void> => {
    setReworkOpen(true);
    setReworkTargets(null);
    setReworkNote('');
    try {
      const r = await listSessionChainNodes(a.session_id);
      const nodes = r.nodes ?? [];
      setReworkTargets(nodes);
      // 默认最后一条（闸门节点常为 waiting；用户可改选任一上游节点）。
      setReworkTarget(nodes.length > 0 ? nodes[nodes.length - 1].node_id : '');
    } catch (e) {
      setReworkTargets([]);
      message.error(errMsg(e, '链节点列表加载失败'));
    }
  };
  const submitRework = async (): Promise<void> => {
    if (!reworkTarget) {
      message.warning('请选择退回重跑的起点节点');
      return;
    }
    setReworkBusy(true);
    try {
      await approvalsApi.rework(a.approval_id, reworkTarget, reworkNote.trim());
      message.success(`已退回重跑：闸门已驳回，将以节点 ${reworkTarget} 为起点续跑`);
      setReworkOpen(false);
      try {
        const fresh = await approvalsApi.getApproval(a.approval_id);
        upsertApproval(fresh);
        onDecided?.(fresh);
      } catch {
        /* 决策已生效，视图刷新失败不误报 */
      }
    } catch (e) {
      message.error(errMsg(e, '退回重跑失败'));
    } finally {
      setReworkBusy(false);
    }
  };

  // 转交提交（批C6）：decision='delegate' + delegate_to；confirm_phrase 仅 L4 面
  //（转交仅非 L4）恒空串；成功后回读全量视图回写 store（与 act 同口径，刷新失败
  // 不得误报「转交失败」诱发重复转交）。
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

  const collapseItems = [
    a.plan_report && {
      key: 'plan',
      label: '方案详情',
      children: <PlanReportView raw={a.plan_report} />,
    },
    // llm_risk_assessment 即 change-control 风控 agent 的 protocol.Report，结构化渲染；异常形态回退原文
    a.llm_risk_assessment && {
      key: 'assessment',
      label: '风险复核意见',
      children: <PlanReportView raw={a.llm_risk_assessment} />,
    },
  ].filter(Boolean) as { key: string; label: string; children: React.ReactNode }[];

  return (
    <Card size="small" style={{ borderColor: pending ? 'var(--fn-color-warning)' : undefined }}>
      <Space orientation="vertical" style={{ width: '100%' }} size={6}>
        <Space wrap size={6}>
          <Badge status={st.color as 'warning'} text={<b>{st.long}</b>} />
          <RiskTag level={a.risk_level} />
          {/* 人话化展示位；原值留 Tooltip 与 L4 短语（后端按原值校验，短语原样不动） */}
          {a.request_type && (
            <Tooltip title={a.request_type}>
              <Tag style={{ marginRight: 0 }}>{requestTypePlain(a.request_type)}</Tag>
            </Tooltip>
          )}
          {!pending && decidedSteps.length > 0 && (
            <Tag color="cyan" style={{ marginRight: 0 }}>
              部分放行：第 {decidedSteps.join('、')} 步
            </Tag>
          )}
          {/* 批C3/C6：pending 单被委派投影（approval_delegated 帧投影），未委派为空不渲染 */}
          {a.delegated_to && (
            <Tag color="purple" style={{ marginRight: 0 }}>
              已转交 {a.delegated_to} 待其决策
            </Tag>
          )}
          {sessionHost && (
            <Tag icon={<DesktopOutlined />} color="gold" style={{ marginRight: 0 }}>
              将在 {sessionHost} 执行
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
        {pending && l4 && !readonly && (
          <Typography.Text type="warning" style={{ fontSize: 12 }}>
            高危操作需两步确认：先输入短语「确认执行 {a.request_type}」点批准，再点一次批准生效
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
              placeholder="备注（可选，随决策记录）"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              autoSize={{ minRows: 1, maxRows: 3 }}
            />
            {!l4 && (
              <Radio.Group
                size="small"
                value={grantMode}
                onChange={(e) => setGrantMode(e.target.value)}
                style={{ fontSize: 12, marginBottom: 4 }}
              >
                <Radio.Button value="ask">每次确认</Radio.Button>
                <Radio.Button value="same">同类免确认</Radio.Button>
                <Radio.Button value="all">全部放行</Radio.Button>
              </Radio.Group>
            )}
            {planSteps.length >= 2 && (
              // 批F2 fix I-2：子集交互单源提取 PartialStepsPicker（计划卡同款同文案）
              <PartialStepsPicker steps={planSteps} selected={selectedSteps} onChange={setSelectedSteps} />
            )}
            <Space.Compact style={{ width: '100%' }}>
              {l4 && (
                <Input
                  placeholder={`确认执行 ${a.request_type}`}
                  value={phrase}
                  onChange={(e) => setPhrase(e.target.value)}
                  style={{ maxWidth: 320 }}
                />
              )}
              {/* 色彩语义与全站对齐（评审 P1）：主色=批准、红=驳回——此前红色主按钮
                  吸睛，急性子用户按「红=拒」直觉误点即放行高危变更。 */}
              <Button type="primary" loading={busy} onClick={() => void act('approved')}>
                {l4 ? (a.l4_first_at ? '批准（第二次·需短语）' : '批准（第一次）') : '批准'}
              </Button>
              <Button danger loading={busy} onClick={() => void act('rejected')}>
                驳回
              </Button>
            </Space.Compact>
            {canRework && (
              <div style={{ marginBottom: 8 }}>
                <Button size="small" type="dashed" onClick={() => void openRework()}>
                  退回重跑…
                </Button>
                <Typography.Text type="secondary" style={{ fontSize: 11, marginLeft: 8 }}>
                  驳回本闸门，并从选定的上游节点重新执行（已完成节点产物复用）
                </Typography.Text>
              </div>
            )}
            {/* 内联转交区（批C6）：仅 403 APPROVAL_FORBIDDEN 且 data.can_delegate 展开已由
                catch 侧保证；此处 l4 守卫为渲染面兜底（委派校验链「非 L4」前端同域收紧） */}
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
              <Tooltip title={a.decision_note?.includes('session_grant') ? '会话同类授权自动放行（操作者此前批准过同类方案）' : '按会话执行方式自动批准（低风险放行），与人工决策同等留痕'}>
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
        {/* 诊断质量反馈（批次四十七）：终态报告一键提交，匿名可提交（快捷档：问题固定备注直提） */}
        {!pending && (
          <FeedbackBlock
            sessionId={a.session_id || useSessionStore.getState().session?.session_id || ''}
            issuePreset="结论依据不足"
          />
        )}
        <Modal
          open={reworkOpen}
          title="退回重跑（从上游节点重新执行）"
          okText="确认退回"
          cancelText="取消"
          confirmLoading={reworkBusy}
          onOk={() => void submitRework()}
          onCancel={() => setReworkOpen(false)}
          destroyOnHidden
        >
          <Space orientation="vertical" size={10} style={{ width: '100%' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              当前闸门会被驳回，链终止后以选中节点为起点续跑；该节点之前的已完成节点产物直接复用。
            </Typography.Text>
            <Select
              style={{ width: '100%' }}
              placeholder={reworkTargets === null ? '节点加载中…' : '选择退回重跑的起点节点'}
              loading={reworkTargets === null}
              value={reworkTarget || undefined}
              onChange={(v) => setReworkTarget(v)}
              options={(reworkTargets ?? []).map((n) => ({
                value: n.node_id,
                label: `${n.node_id} · ${n.status || '未知'}`,
              }))}
              notFoundContent="没有已执行的链节点（非链式运行或事件缺失）"
            />
            <Input.TextArea
              placeholder="退回说明（可选）：写入下一轮输入，告诉执行方要修什么"
              value={reworkNote}
              onChange={(e) => setReworkNote(e.target.value)}
              autoSize={{ minRows: 2, maxRows: 5 }}
              maxLength={2000}
              showCount
            />
          </Space>
        </Modal>
      </Space>
    </Card>
  );
});

// 审批卡入口（批F2）：request_type=plan 分派计划卡（三钮：批准并执行/仅认可方案/
// 拒绝修订 + 事件窗清单投影）；其余类型落操作类本体，既有行为零回归。
export const ApprovalCard = memo(function ApprovalCard(props: ApprovalCardProps) {
  if (props.approval.request_type === 'plan') {
    return <PlanApprovalCard {...props} />;
  }
  return <OperationApprovalCard {...props} />;
});
