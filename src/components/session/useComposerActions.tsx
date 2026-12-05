// 会话动作执行域（批H3 自 Composer.tsx 拆出）：对话模式/执行策略切换、模型档案与
// 专家钉扎选择器、重命名、斜杠动作命令分派（/compact /model /expert /policy /share
// /fork /rename /export）与 /帮助 一览。全部走既有封装通道（零新增端点），执行体
// 逐字未动——只把「需要组件上下文的 message/modal」收进本 hook，Composer 保留输入
// 与面板状态。输入侧两个写点经回调回宿主：clearInput（斜杠执行后清空+落草稿）、
// stripMention（钉扎专家后剥词尾 @token）。
import { App as AntApp, Input } from 'antd';
import { useState } from 'react';
import {
  compactSession, createSessionShare, forkSession, listModels, renameSession,
  setSessionMode, setSessionModel, setSessionPinned, setSessionPolicyMode,
} from '../../api/sessions';
import { listExperts, type ExpertView } from '../../api/experts';
import { getCaseReport } from '../../api/reports';
import { copyText } from '../../utils/clipboard';
import { errMsg } from '../../api/client';
import {
  COMPACT_RUNNING_HINT, SLASH_COMMANDS, slashArg,
  type ConvMode, type SlashAction, type SlashCmdDef,
} from './slashCommands';
import { useSessionStore } from '../../store/sessionStore';
import { useAssetScopeStore } from '../../store/assetScopeStore';
import { policyModePlain } from '../../utils/vocab';
import type { SessionView } from '../../types/api';
import type { PolicyMode } from '../../types/domain';

interface ComposerActionsOptions {
  sessionID?: string;
  session?: SessionView;
  running?: boolean;
  convMode?: ConvMode;
  policyMode?: string;
  retryDetail: () => void;
  clearInput: () => void; // 斜杠执行后清空输入并清草稿
  stripMention: () => void; // 钉扎专家后剥词尾 @token
}

export function useComposerActions(opts: ComposerActionsOptions) {
  const { sessionID, session, running, convMode, policyMode, retryDetail, clearInput, stripMention } = opts;
  const { message, modal } = AntApp.useApp();
  const scopeSurface = useAssetScopeStore((s) => s.surface);
  const loadScope = useAssetScopeStore((s) => s.load);
  const itemOfScope = useAssetScopeStore((s) => s.itemOf);
  const [experts, setExperts] = useState<ExpertView[] | null>(null); // /expert 动作弹层数据源（openExpertPicker 惰性取，与 @ 面板无关）
  const [switching, setSwitching] = useState(false);
  const [policySwitching, setPolicySwitching] = useState(false);

  const pickExpert = async (slug: string) => {
    if (!sessionID) return;
    stripMention();
    try {
      await setSessionPinned(sessionID, slug);
      message.success(`已钉扎 ${slug}（下一轮直派该专家；出域自动改派纪律不变）`);
      retryDetail();
    } catch (e) {
      message.error(errMsg(e, '钉扎失败'));
    }
  };
  const doUnpin = () => {
    if (!sessionID) return;
    void setSessionPinned(sessionID, '')
      .then(() => {
        message.success('已解除钉扎，回落自动路由');
        retryDetail();
      })
      .catch((e) => message.error(errMsg(e, '解钉失败')));
  };

  // 执行策略切换（批次二百五十，对标 ZCode 权限模式运行中可切）：下一轮生效（进行中的
  // 轮按已读档位跑完，thinking 同纪律）。审批分离开启时切 auto|full 服务端 403——
  // 原因经 errMsg 透出，不在前端复制钳制判据（单源在服务层）。
  const switchPolicy = (m: PolicyMode) => {
    if (!sessionID || m === ((policyMode || 'confirm') as PolicyMode)) return;
    setPolicySwitching(true);
    void setSessionPolicyMode(sessionID, m)
      .then(() => {
        message.success(`执行策略已切「${policyModePlain(m)?.label ?? m}」（下一轮生效）`);
        retryDetail();
      })
      .catch((e) => message.error(errMsg(e, '切换失败')))
      .finally(() => setPolicySwitching(false));
  };

  // 模式切换：会话级档位即时生效（进行中的轮按已读模式跑完，下一轮走新流程）
  const switchMode = (m: ConvMode) => {
    // 服务端「未设模式」回的是**空串**（非 null/undefined）⇒ 兜底必须用 || 而不是 ??
    // （?? 不兜空串 ⇒ 切到 auto 时判不出「已是 auto」，多打一次 API；提示里模式名也会整段空掉）。
    if (!sessionID || m === (convMode || 'auto')) return;
    setSwitching(true);
    void setSessionMode(sessionID, m)
      .then(() => {
        message.success(
          m === 'quick'
            ? '已切快速咨询：跳过分诊直派问答专家（秒级）'
            : m === 'deep'
              ? '已切深度诊断：强制完整深诊'
              : '已切回智能分诊',
        );
        retryDetail();
      })
      .catch((e) => message.error(errMsg(e, '切换失败')))
      .finally(() => setSwitching(false));
  };

  // ── 动作命令分派表（批D1）：8 条 /动作 全走既有封装通道，零新增端点。 ──
  // 选模（与 ModelDropdown 同口径：anon_locked=关闭，空清单=单档部署提示）。
  const pickModel = (profile: string) => {
    if (!sessionID) return;
    void setSessionModel(sessionID, profile)
      .then(() => {
        message.success(profile ? `已选模型档案「${profile}」（下一轮生效）` : '已回落平台缺省模型（下一轮生效）');
        retryDetail();
      })
      .catch((e) => message.error(errMsg(e, '切换失败')));
  };
  const openModelPicker = () => {
    void listModels()
      .then((r) => {
        const items = r.anon_locked ? [] : r.items ?? [];
        if (items.length === 0) {
          message.info('本站未配置多模型档案（或匿名被锁）：保持平台缺省分档');
          return;
        }
        const handle = modal.info({
          title: '选择模型档案（会话级，下一轮生效）',
          content: (
            <div className="composer-mode-menu" style={{ minWidth: 280 }}>
              <button
                type="button"
                className="composer-mode-item"
                onClick={() => {
                  handle.destroy();
                  pickModel('');
                }}
              >
                <span className="composer-mode-item-label">平台缺省（自动分档）</span>
              </button>
              {items.map((o) => (
                <button
                  key={o.name}
                  type="button"
                  className="composer-mode-item"
                  onClick={() => {
                    handle.destroy();
                    pickModel(o.name);
                  }}
                >
                  <span className="composer-mode-item-label">{o.name.startsWith('cred:') ? `${o.name.slice(5)}（自带）` : o.name}</span>
                  {o.model && <span className="composer-mode-item-hint">{o.model}</span>}
                </button>
              ))}
            </div>
          ),
        });
      })
      .catch((e) => message.error(errMsg(e, '读取模型档案失败')));
  };
  // 钉专家（等价 @ 提及通道：同名册过滤 + 可用面口径，选中走同一 pickExpert）。
  const openExpertPicker = () => {
    if (scopeSurface === null) void loadScope();
    const ensure =
      experts !== null
        ? Promise.resolve(experts)
        : listExperts()
            .then((r) => {
              const list = r.experts ?? [];
              setExperts(list);
              return list;
            })
            .catch(() => [] as ExpertView[]);
    void ensure.then((list) => {
      const cands = list
        .filter((e) => e.enabled)
        .filter((e) => {
          const it = itemOfScope('experts', e.slug);
          return !it || it.effective_enabled;
        });
      if (cands.length === 0) {
        message.warning('暂无可用专家（名册不可得，或本人关闭/天花板内的专家不展示）');
        return;
      }
      const handle = modal.info({
        title: '钉扎执行专家（下一轮直派；等价 @ 提及）',
        content: (
          <div className="composer-mode-menu" style={{ minWidth: 280 }}>
            {cands.map((e) => (
              <button
                key={e.slug}
                type="button"
                className="composer-mode-item"
                onClick={() => {
                  handle.destroy();
                  void pickExpert(e.slug);
                }}
              >
                <span className="composer-mode-item-label">{e.name}</span>
                <span className="composer-mode-item-hint">{e.slug}</span>
              </button>
            ))}
          </div>
        ),
      });
    });
  };
  // 重命名（D1-M1，ledger 顺手收）：返回 promise 且失败上抛——modal onOk 挂同一承诺，
  // 失败时弹层不关、输入不丢（此前返回 void，失败也关弹层，长标题白打）；错误展示
  // 仍走 message.error，上抛只服务 antd 的「rejected ⇒ 弹层保持」语义。
  const doRenameSession = (title: string): Promise<void> => {
    if (!sessionID) return Promise.resolve();
    return renameSession(sessionID, title)
      .then(() => {
        message.success('已重命名');
        retryDetail();
      })
      .catch((e) => {
        message.error(errMsg(e, '重命名失败'));
        throw e;
      });
  };
  const runSlashAction = (action: SlashAction, arg: string) => {
    if (!sessionID) return;
    switch (action) {
      case 'compact':
        // running 灰显+拦在前端（提示等本轮结束，文案单源 COMPACT_RUNNING_HINT——
        // D1-M2：与面板灰显点击提示同源）；后端 running 拒绝是既有闸。
        if (running) {
          message.warning(COMPACT_RUNNING_HINT);
          return;
        }
        void compactSession(sessionID)
          .then((r) => {
            if (r.compacted) message.success('已压缩跨轮记忆');
            else message.info('暂无待压缩的新内容');
            retryDetail();
          })
          .catch((e) => message.error(errMsg(e, '压缩失败')));
        return;
      case 'model':
        openModelPicker();
        return;
      case 'expert':
        openExpertPicker();
        return;
      case 'policy': {
        const m = arg as PolicyMode;
        if (m === 'confirm' || m === 'auto' || m === 'plan' || m === 'full') switchPolicy(m);
        else message.warning('用法：/policy confirm|auto|plan|full（等价 /确认 /自动 /计划 /全放）');
        return;
      }
      case 'share':
        // 复用 ShareButton 同一创建+复制链路（createSessionShare + copyText 单源）。
        void createSessionShare(sessionID)
          .then((r) => {
            const link = `${window.location.origin}/console#/share/${r.token}`;
            void copyText(link)
              .then(() => message.success('分享链接已创建并复制'))
              .catch(() => message.warning(`链接已创建，复制失败，请手动复制：${link}`));
          })
          .catch((e) => message.error(errMsg(e, '创建分享失败')));
        return;
      case 'fork':
        modal.confirm({
          title: '分叉当前会话？',
          content: '将开出一条新会话承接原会话上下文；新会话归属你，并会消耗额度。',
          okText: '确认分叉',
          cancelText: '取消',
          onOk: () =>
            forkSession(sessionID)
              .then((r) => {
                message.success('已分叉为新会话');
                // 回调里不能调 hook ⇒ 取 store 快照跳新会话（与 SessionHeader.doFork 同法）。
                useSessionStore.getState().selectSession(r.session_id);
              })
              .catch((e) => message.error(errMsg(e, '分叉失败'))),
        });
        return;
      case 'rename':
        // 带参直改（/rename 新标题）；无参弹输入框。带参路径吞掉 rejection（错误已
        // 经 message.error 示出；D1-M1 的上抛只服务弹层 onOk 的「失败不关」语义，
        // 此处无弹层可保，不接住会成未处理拒绝）。
        if (arg) {
          void doRenameSession(arg).catch(() => {});
          return;
        }
        {
          let input = '';
          modal.confirm({
            title: '重命名会话',
            content: (
              <Input
                placeholder="新标题（留空则取消）"
                maxLength={80}
                autoFocus
                onChange={(e) => {
                  input = e.target.value;
                }}
              />
            ),
            okText: '重命名',
            cancelText: '取消',
            onOk: () => {
              const t = input.trim();
              if (!t) {
                message.warning('标题不能为空');
                return Promise.reject(new Error('标题不能为空'));
              }
              return doRenameSession(t);
            },
          });
        }
        return;
      case 'export': {
        const caseId = session?.case_id;
        if (!caseId) {
          message.warning('当前会话还没有可导出的诊断报告');
          return;
        }
        void getCaseReport(caseId, 'full')
          .then((md) => {
            const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${caseId}.md`;
            a.click();
            URL.revokeObjectURL(url);
            message.success('终报 markdown 已下载');
          })
          .catch((e) => message.error(errMsg(e, '导出失败')));
        return;
      }
    }
  };

  // 斜杠执行体（批次二百五十四，批D1 单源化）：匹配与分组序在 slashCommands.ts
  // 单源；本函数只按 kind 分派——模式/策略/解钉/动作/帮助。
  const execSlash = (c: SlashCmdDef, raw = '') => {
    clearInput();
    if (c.kind === 'mode' && c.target) switchMode(c.target as ConvMode);
    else if (c.kind === 'policy' && c.target) switchPolicy(c.target as PolicyMode);
    else if (c.kind === 'unpin') doUnpin();
    else if (c.kind === 'action' && c.action) runSlashAction(c.action, slashArg(c, raw));
    else if (c.kind === 'help') {
      modal.info({
        title: '斜杠命令',
        content: (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {SLASH_COMMANDS.map((x) => (
              <div key={x.key} style={{ fontSize: 12 }}>
                <b className="mono">{x.key}</b>
                {(x.aliases?.length ?? 0) > 0 && <span className="mono">（{x.aliases!.join(' ')}）</span>}
                {' — '}{x.label}：{x.desc}
              </div>
            ))}
          </div>
        ),
      });
    }
  };

  return { execSlash, pickExpert, switchMode, switchPolicy, switching, policySwitching };
}