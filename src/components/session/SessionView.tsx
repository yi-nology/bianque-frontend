// SessionView -- 会话视图（M2a 从 App.tsx 抽出，G36 前置①：壳落地前置——会话
// 三分支原从 App 内联渲染，阻碍新壳落地；本组件自包含消费 session/auth/
// createSession 三 store 与注入/停止逻辑，App 只挂壳）。行为逐字保持（strangler
// 零行为变化纪律）：Welcome 空态/失败与骨架/WorkbenchDock 三分支的渲染与文案、
// 注入受理即刷排队、中断回填让位提示、停止受理双形态分派全部原样搬移。
import { App as AntApp } from 'antd';
import { useEffect, useRef } from 'react';
import { Button, Skeleton, Typography } from 'antd';
import { cancelSession, pauseSession, resumeSession } from '../../api/sessions';
import { isErrorCode, errMsg } from '../../api/client';
import { useInjectInput } from '../../hooks/useInjectInput';
import { useSessionStore } from '../../store/sessionStore';
import { useAuthStore } from '../../store/authStore';
import { useAssistantPrefStore } from '../../store/assistantPrefStore';
import { useCreateSessionStore } from '../../store/createSessionStore';
import { BianqueMark } from '../shared/BianqueMark';
import { ErrorPanel, ErrorPanelActions } from '../shared/ErrorPanel';
import { ErrorBoundary } from '../shared/ErrorBoundary';
import { isTerminalStatus } from '../../utils/sessionStatus';
import { Welcome } from './Welcome';
import { SessionHeader } from './SessionHeader';
import { TargetPendingCard } from './TargetPendingCard';
import { Composer } from './Composer';
import { EventTimeline } from '../timeline/EventTimeline';
import { WorkbenchDock } from '../workbench/WorkbenchDock';

export function SessionView() {
  const { message } = AntApp.useApp();
  const selectedId = useSessionStore((s) => s.selectedId);
  const session = useSessionStore((s) => s.session);
  const detailError = useSessionStore((s) => s.detailError);
  const retryDetail = useSessionStore((s) => s.retryDetail);
  const selectSession = useSessionStore((s) => s.selectSession);
  const refreshSessions = useSessionStore((s) => s.refreshSessions);
  const anonymous = useAuthStore((s) => s.role === 'anonymous');
  const identity = useAuthStore((s) => s.identity);
  const setLoginOpen = useAuthStore((s) => s.setLoginOpen);
  const openCreate = useCreateSessionStore((s) => s.openWith);
  // 助手偏好（LoopForge「AI 助手设置」对齐）：生成中发送按 steer_on_send 决定
  // 排队（缺省）还是立即发送/引导（takeover）；登录后加载一次，设置页保存即时回写。
  const steerOnSend = useAssistantPrefStore((s) => s.pref?.steer_on_send === true);
  const loadAssistantPref = useAssistantPrefStore((s) => s.load);
  const resetAssistantPref = useAssistantPrefStore((s) => s.reset);
  useEffect(() => {
    if (anonymous) {
      resetAssistantPref();
      return;
    }
    void loadAssistantPref(identity);
  }, [anonymous, identity, loadAssistantPref, resetAssistantPref]);

  // 注入+反馈通道下沉 useInjectInput 单源（批三百）；批E1：注入受理成功即刷排队面。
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
      // accepted=true = 他副本编排中（P2-1）；批A4：CANCEL_ACCEPTED 是 code=0 成功信封
      //（data.accepted=true）——按 data 字段分派不依赖 message 文案；错误信封形态
      //（旧后端）同为受理，按机器码走 info。
      message.success(r.accepted ? '停止已受理（他副本编排中，正在转发取消）' : '已停止当前编排');
    } catch (e) {
      if (isErrorCode(e, 'CANCEL_ACCEPTED')) {
        message.info('停止已受理（他副本编排中，正在转发取消）');
        return;
      }
      message.error(errMsg(e, '停止失败'));
    }
  };

  // 工作流暂停/继续（#28）：状态落 DB 后回拉详情（SSE 也会推 session_paused/resumed，
  // 但详情是状态位权威源，不依赖事件到达时序）。
  const pauseRun = async (): Promise<void> => {
    if (!selectedId) return;
    try {
      await pauseSession(selectedId);
      message.success('已请求暂停：当前节点跑完后在波次边界让行');
      retryDetail();
    } catch (e) {
      message.error(errMsg(e, '暂停失败（仅运行中的工作流可暂停）'));
    }
  };

  const resumeRun = async (): Promise<void> => {
    if (!selectedId) return;
    try {
      await resumeSession(selectedId);
      message.success('已继续，正在恢复同一轮');
      retryDetail();
    } catch (e) {
      message.error(errMsg(e, '继续失败'));
    }
  };

  // 中断回填让位提示（批E2）：store 不覆盖只 bump inputKeptTick——按值变化边沿弹
  // 「已保留你的输入」（tick 只增不减、不随会话切换重置，故用 ref 锁边沿）。
  const inputKeptTick = useSessionStore((s) => s.inputKeptTick);
  const keptTickRef = useRef(inputKeptTick);
  useEffect(() => {
    if (inputKeptTick === keptTickRef.current) return;
    keptTickRef.current = inputKeptTick;
    message.info('已保留你的输入');
  }, [inputKeptTick, message]);

  if (!selectedId) {
    return (
      <Welcome
        onCreated={(id) => {
          refreshSessions();
          selectSession(id);
          message.success('已发起，正在分诊');
        }}
        onAdvanced={() => openCreate()}
      />
    );
  }
  if (!session) {
    return (
      <div style={{ flex: 1, display: 'grid', placeItems: 'center', padding: 24 }}>
        {detailError ? (
          <div style={{ width: 'min(560px, 100%)' }}>
            {anonymous ? (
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
    );
  }
  return (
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
        paused={session.status === 'paused'}
        canPause={session.entry === 'chain'}
        targetPending={session.target_pending ?? false}
        onSubmit={(t, fids) => void submitInput(t, session.status === 'running' && steerOnSend, fids)}
        onTakeover={(t, fids) => void submitInput(t, true, fids)}
        onStop={() => void stopSession()}
        onPause={() => void pauseRun()}
        onResume={() => void resumeRun()}
      />
    </WorkbenchDock>
  );
}
