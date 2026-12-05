// 底部输入条：@ant-design/x Sender（Enter 提交 / Shift+Enter 换行）。
// 终态会话的注入重开一轮编排；运行中注入自动排队、本轮成功收尾后续跑（后端消费）；
// 运行中另有「接管并重启」（takeover：中断当前轮立即开新一轮）与「停止」（取消编排）。
// onSubmit/onTakeover 返回 false（注入失败）时保留输入与待发附件——长故障描述打两遍
// 是真痛苦。composerDraftStore 外部预填（澄清快捷应答）：draft 变化即并入输入框，
// 确认权在用户。模式切换器（批次三十九，对标 ZCode composer 左下模式簇）：auto 智能
// 分诊 / quick 快答 / deep 深诊——会话级档位即时生效，下一轮编排走对应流程。
// 附件上传（批次八十三，先传后绑）：选中即传（Upload beforeUpload 拦截自传），待发
// 芯片可移除；随提交下发 file_ids，成功即清、失败保留（与文本同纪律）。
// 输入台内聚（批次一百六十七）：待发附件收进 Sender header（X Attachments 文件卡，
// 悬停遮罩删除）；模式簇与停止/接管收进 Sender footer（输入卡内左下，卡外不再露行）。
// 斜杠命令面板（批次二百五十四，对标 ZCode 斜杠指令）：输入以 / 开头弹白名单命令——
// 路由档五切+策略档四切+帮助，全部确定性本地动作（映射既有 switchMode/switchPolicy
// 通道），不进 LLM 不进路由；Enter 精确匹配即执行，未匹配按普通文本发送（slash 前缀
// 对分诊无害）。草稿持久化（同批）：会话级 localStorage——切会话不丢长故障描述，
// 发送成功即清，外部预填（快捷应答）优先。
// 批D1：斜杠注册表单源化到 ./slashCommands（存量 11 条原样迁入），扩面 8 条动作命令
// （/compact /model /expert /policy /share /fork /rename /export，全部走既有封装零新增
// 端点），/帮助 与 /help 别名并轨；面板按 kind 分组渲染（模式与策略在上、会话动作居中、
// 帮助收尾），运行中 /compact 灰显拦截（后端 running 拒绝是既有闸，前端只做提示前置）。
// 批D2：@ 弹层从单组专家升级为六组资源 listbox（专家=钉扎语义原样 + 主机/集群/故障链/
// 知识/自动化=插入 [@type:name] 纯文本标记，spec §3.2 明文形态，发送面零转换、不校验
// 资源存在性）；数据组装/分组过滤/标记注入在 ./atResources 单源（惰性加载+缓存+失败
// 静默降级），chip 视觉走 .composer-at-chip token 样式（禁硬编码色，对齐 G1 纪律）。
// 批H2：巨石拆分收口——@/斜杠候选面板 UI 拆到 ./composerPanels（DOM/aria 逐字未动），
// 发送管线（输入历史 + send/takeover/draft 协同）拆到 ./composerSend；本文件保留
// 状态机接线与 Sender 装配（H3 后动作执行体也移出，本文件只留输入/面板状态）。
// 批H3：940 行→430 行的第二刀（零语义变化）——键盘判序纯函数拆到 ./composerKeyboard
// （带单测 15 例）、附件上传域拆到 ./useComposerUploads、历史翻查拆到 ./useComposerHistory、
// 会话动作执行域（模式/策略切换、选模/钉专家、重命名、斜杠动作分派、/帮助）拆到
// ./useComposerActions、动作行 UI（ModePicker + 暂停/继续/停止/接管）拆到 ./composerFooter；
// 本文件只剩草稿状态、@/斜杠面板状态与 Sender 装配。
import { DeleteOutlined, PaperClipOutlined } from '@ant-design/icons';
import { Attachments, Sender } from '@ant-design/x';
import { App as AntApp, Button, Tooltip, Upload } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildAtGroups, ensureAtResources, injectAtToken, type AtRef } from './atResources';
import {
  COMPACT_RUNNING_HINT, matchSlash, resolveExact, sortForPanel,
  type ConvMode,
} from './slashCommands';
import { createComposerSend } from './composerSend';
import { resolveComposerKey } from './composerKeyboard';
import { useComposerUploads } from './useComposerUploads';
import { useComposerHistory } from './useComposerHistory';
import { useComposerActions } from './useComposerActions';
import { ComposerFooter } from './composerFooter';
import { QueueCard } from '../timeline/QueueCard';
import { AtPanel, SlashPanel } from './composerPanels';
import { useComposerDraftStore } from '../../store/composerDraftStore';
import { useAssetScopeStore } from '../../store/assetScopeStore';
import { useSessionStore } from '../../store/sessionStore';
import { readDraft, writeDraft } from '../../utils/composerDraft';
import { isPendingStart } from '../../utils/sessionStatus';
import type { SessionView } from '../../types/api';

// 批E2：DRAFT_KEY/readDraft/writeDraft 抽到 utils/composerDraft 单源（sessionStore 中断
// 回填只读判「输入框是否已有草稿」需要同一键格式；store 反向 import 组件会成环）——
// 统一 import，函数体逐字未动，行为零变化。

export function Composer(props: {
  sessionID?: string;
  session?: SessionView; // 会话级「下一轮生效」控件（思考档/模型档案）的宿主
  convMode?: ConvMode;
  policyMode?: string;
  terminal?: boolean;
  running?: boolean;
  targetPending?: boolean;
  // 工作流暂停/继续（#28）：paused=当前处于暂停态；canPause=entry=chain 才显示暂停钮。
  paused?: boolean;
  canPause?: boolean;
  onSubmit: (text: string, fileIds: string[]) => Promise<boolean> | boolean | void;
  onTakeover?: (text: string, fileIds: string[]) => Promise<boolean> | boolean | void;
  onStop?: () => void;
  onPause?: () => void;
  onResume?: () => void;
}) {
  const { sessionID, session, convMode, policyMode, terminal, running, targetPending, onSubmit, onTakeover, onStop, paused, canPause, onPause, onResume } = props;
  const { message } = AntApp.useApp();
  const retryDetail = useSessionStore((s) => s.retryDetail);
  // 可用面（批 680）：@ 候选与「我的插件」同口径——本人关闭/天花板内的专家不展示。
  const scopeSurface = useAssetScopeStore((s) => s.surface);
  const loadScope = useAssetScopeStore((s) => s.load);
  // 初挂载即取回本会话草稿（批次二百五十四：刷新/再次进入不丢）；切会话走下方 effect。
  const [value, setValue] = useState(() => readDraft(sessionID));
  // 附件上传域（批H3 拆出）：点选/拖拽/粘贴三入口共用一条「先传后绑」通道。
  const {
    pendingFiles, uploading, dragOver, pickOne, removeFile, clearPendingFiles,
    onDragOver, onDragLeave, onDrop, onPaste,
  } = useComposerUploads();
  // 输入历史域（批H3 拆出）：histRef 持本会话历史，切会话即重载并退出翻查态。
  const { histRef, histIdx, setHistIdx, syncHistory } = useComposerHistory(sessionID);
  // 会话动作执行域（批H3 拆出）：模式/策略切换、选模/钉专家、重命名、斜杠动作分派。
  const { execSlash, pickExpert, switchMode, switchPolicy, switching, policySwitching } = useComposerActions({
    sessionID,
    session,
    running,
    convMode,
    policyMode,
    retryDetail,
    clearInput: () => {
      setValue('');
      writeDraft(sessionID, '');
    },
    stripMention: () => setValue((v) => v.replace(/@[^\s@]*$/, '').trimStart()),
  });
  // 候选面板键盘导航（批次623）：此前 @/斜杠候选只能用鼠标点；↑/↓ 选择、Enter 确认、
  // Esc 收起。suppressSubmit 防「Enter 选择候选」同时触发 Sender 的发送。
  const [slashIdx, setSlashIdx] = useState(0);
  const [atIdx, setAtIdx] = useState(0);
  const [atSuppressed, setAtSuppressed] = useState(false);
  const [slashSuppressed, setSlashSuppressed] = useState(false);
  const suppressSubmit = useRef(false);
  const draft = useComposerDraftStore((s) => s.draft);
  const seq = useComposerDraftStore((s) => s.seq);
  const consume = useComposerDraftStore((s) => s.consume);

  useEffect(() => {
    if (seq > 0 && draft) {
      setValue(draft);
      writeDraft(sessionID, draft); // 快捷应答预填同步落草稿（与敲入同持久化面）
      consume();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq]);

  // 草稿持久化（批次二百五十四）：会话切换=存旧会话输入+恢复新会话草稿（长故障
  // 描述切去别的会话再回来不重打）；输入实时快照进 ref，卸载/切换时落盘。外部
  // 预填（快捷应答）经 draft store 并入，优先级在其上（seq effect 后触发覆盖）。
  const valueRef = useRef(value);
  valueRef.current = value;
  const sidRef = useRef(sessionID);
  useEffect(() => {
    if (sidRef.current === sessionID) return;
    writeDraft(sidRef.current, valueRef.current);
    sidRef.current = sessionID;
    const restored = readDraft(sessionID);
    if (restored) setValue(restored);
  }, [sessionID]);
  useEffect(() => () => writeDraft(sidRef.current, valueRef.current), []); // 卸载兜底
  const onInputChange = (v: string) => {
    setValue(v);
    setHistIdx(-1); // 真实编辑即退出翻查态
    setAtSuppressed(false);
    setSlashSuppressed(false);
    // 随敲落盘（批次二百五十四）：不只靠切换/卸载时机——浏览器崩溃/标签回收同样保内容。
    writeDraft(sessionID, v);
  };

  // 输入历史翻查（批三百）：histRef 持本会话历史，切会话即重载并退出翻查态。
  const setFromHistory = (text: string) => {
    setValue(text);
    writeDraft(sessionID, text);
  };

  // @ 资源引用（批次二百五十五专家钉扎 + 批D2 扩五类资源分组）：词首 @ 触发分组
  // 候选弹层——专家=钉扎语义原样（SetSessionPinned 服务端复用创建面校验缝，输入剥掉
  // @token：钉扎是会话属性不是消息内容，解钉走 /解钉 或再 @ 选他队专家）；其余五组
  // （主机/集群/故障链/知识/自动化）=剥 @query 插入 [@type:name] 纯文本标记（spec
  // §3.2 明文形态，发送面零转换、发送前不校验资源存在性——后端注入语义挂账）。
  // 候选数据/分组过滤/标记注入在 ./atResources 单源（惰性加载+缓存+失败静默降级）；
  // 这里只补面板 UI（分组 listbox + 键盘导航 + 分派）。
  const atMatch = /(?:^|\s)@([^\s@]*)$/.exec(value);
  const atActive = !!atMatch;
  const atQuery = atMatch ? atMatch[1] : '';
  // 数据惰性加载（批D2）：首次 @ 五源并行取一次进模块缓存；atLoaded 计数把「加载
  // 完成」折进渲染依赖（模块缓存非响应式），scopeSurface 同理（专家可用面过滤在
  // atResources 内读 store 快照）。atLoading 记「本轮 ensure 在途」——未加载窗口
  // 的 Enter 守卫（批D2 fix M-1）靠它圈界。
  const [atLoaded, setAtLoaded] = useState(0);
  const [atLoading, setAtLoading] = useState(false);
  useEffect(() => {
    if (!atActive) return;
    setAtLoading(true);
    void ensureAtResources()
      .catch(() => undefined) // 降级在模块内收口（失败源不落缓存，下次 @ 重试）：这里只兜 promise
      .then(() => {
        setAtLoading(false);
        setAtLoaded((n) => n + 1);
      });
  }, [atActive]);
  const atGroups = useMemo(
    () => (atActive ? buildAtGroups(atQuery) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [atActive, atQuery, atLoaded, scopeSurface],
  );
  const atFlat = useMemo(() => atGroups.flatMap((g) => g.items), [atGroups]);
  const atOpen = atActive && atFlat.length > 0 && !atSuppressed;
  const atCur = Math.min(atIdx, Math.max(atFlat.length - 1, 0));
  useEffect(() => {
    setAtIdx(0);
  }, [atQuery]);
  // 可用面懒加载（批 680）：首次 @ 时取一次，之后 store 缓存；失败静默（过滤降级）。
  useEffect(() => {
    if (atActive && scopeSurface === null) void loadScope();
  }, [atActive, scopeSurface, loadScope]);
  // 面板分派（批D2）：专家=钉扎原样（批次255）；其余=injectAtToken 剥 @query 插
  // [@type:name] 纯文本标记（不安全名/非弹层态原文返回，宁窄勿吞）。
  const pickAtRef = (ref: AtRef) => {
    if (ref.type === 'expert') {
      void pickExpert(ref.name);
      return;
    }
    const next = injectAtToken(valueRef.current, ref);
    setValue(next);
    writeDraft(sessionID, next);
  };

  // 斜杠命令面板（批次二百五十四，批D1 单源化）：value 以 / 开头即弹白名单匹配——
  // 匹配与分组序在 slashCommands.ts 单源；Enter 精确匹配执行（含别名与带参形态），
  // 未匹配按普通文本发送（slash 前缀对分诊无害）。
  const slashQuery = value.startsWith('/') ? value.trim() : '';
  const slashMatches = useMemo(() => sortForPanel(matchSlash(slashQuery)), [slashQuery]);
  const slashOpen = slashQuery.length > 0 && slashMatches.length > 0 && !slashSuppressed;
  const slashCur = Math.min(slashIdx, Math.max(slashMatches.length - 1, 0));
  useEffect(() => {
    setSlashIdx(0);
  }, [slashQuery]);

  // 提交后清空（成功才清）；失败时文本与附件都保留重试。管线本体在 ./composerSend
  //（批H2 拆出：send/takeover 共用一条，含草稿消费与失败回退）——此处以当帧状态
  // 传入 deps 重建（语义=原内联闭包对当帧 render 状态的捕获）。
  const send = createComposerSend({
    sessionID,
    value,
    setValue,
    pendingFiles,
    clearPendingFiles,
    syncHistory,
  });

  const takeoverSend = () => send(onTakeover);

  return (
    <div
      className={dragOver ? 'composer-dock composer-dock--dragover' : 'composer-dock'}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onPaste={onPaste}
    >
      {/* 排队托盘贴输入框上方（Codex/LoopForge 形态）：运行中注入的输入就地可见、可
          引导/编辑/删除；空队列组件自身不渲染，不占位。 */}
      {sessionID ? <QueueCard key={sessionID} sessionID={sessionID} /> : null}
      <Sender
        placeholder={
          // 目标占位符只在系统真在等目标时出现（批次二百六十一显示契约）：终端态会话的
          // target_pending 是后续轮路由的潜伏位（后端保留），不是向用户的索取——问候/
          // 概念类直答轮报告已声明「不涉及主机」，再索主机自相矛盾（实弹 sess-1010-akyekwwv）。
          // 待开轮（created 骨架，批673）优先：输入即开轮（后端排队路 admitted 含
          // created，注入即被 dispatcher 认领）——此前锁在「补充信息」模式 ⇒ 死锁。
          isPendingStart(session?.status)
            ? '输入以发起本轮诊断'
            : targetPending && !terminal
              ? '回复选项序号，或直接输入目标（主机名 / IP / 集群名）'
              : terminal
                ? '这台机器有新问题？直接输入，重新发起一轮诊断'
                : '随时补充信息（可附日志/配置文件），本轮结束后自动接着查'
        }
        value={value}
        onChange={onInputChange}
        onKeyDown={(e) => {
          // 键盘决策纯函数（批H3）：判序三组（@/斜杠候选 > Esc 中断 > 历史翻查）
          // 在 ./composerKeyboard 单源；这里只把 action 落成 preventDefault/stop 与
          // 状态变更（与原内联分支逐条等价，单测见 composerKeyboard.test）。
          const action = resolveComposerKey(e.key, {
            atActive,
            atOpen,
            atLoading,
            atLen: atFlat.length,
            atCur,
            slashOpen,
            slashLen: slashMatches.length,
            slashCur,
            running: !!running,
            value,
            histIdx,
            histLen: histRef.current.length,
          });
          if (!action) return;
          const stop = () => {
            e.preventDefault();
            e.stopPropagation();
          };
          const guardSubmit = () => {
            suppressSubmit.current = true;
            window.setTimeout(() => {
              suppressSubmit.current = false;
            }, 200);
          };
          switch (action.type) {
            case 'at-loading-guard':
              stop();
              guardSubmit();
              return;
            case 'at-move':
              stop();
              setAtIdx(action.index);
              return;
            case 'at-pick': {
              stop();
              guardSubmit();
              const picked = atFlat[atCur];
              if (picked) pickAtRef(picked);
              return;
            }
            case 'close-at':
              stop();
              setAtSuppressed(true);
              return;
            case 'slash-move':
              stop();
              setSlashIdx(action.index);
              return;
            case 'slash-exec':
              stop();
              guardSubmit();
              execSlash(slashMatches[slashCur], value);
              return;
            case 'close-slash':
              stop();
              setSlashSuppressed(true);
              return;
            case 'esc-stop':
              // 原分支仅在有 onStop 时才吞掉这记 Esc；无停止通道时保持浏览器默认。
              if (!onStop) return;
              stop();
              onStop();
              return;
            case 'hist':
              e.preventDefault();
              if (action.index === -1) {
                setHistIdx(-1);
                setFromHistory('');
              } else {
                setHistIdx(action.index);
                setFromHistory(histRef.current[action.index]);
              }
              return;
          }
        }}
        onSubmit={(_text) => {
          // 「Enter 选择候选」会与 Sender 的发送同帧竞态：选择分支已 guard，这里吃掉
          // 同一帧的提交，避免把 "@专家" 或 "/命令" 当成普通消息发出去。
          if (suppressSubmit.current) {
            suppressSubmit.current = false;
            return;
          }
          const exact = resolveExact(value);
          if (exact) {
            execSlash(exact, value);
            return;
          }
          send(onSubmit);
        }}
        prefix={
          <Upload
            multiple
            showUploadList={false}
            beforeUpload={(file) => {
              void pickOne(file);
              return Upload.LIST_IGNORE; // 手动接管：不进默认列表，进度走待发芯片
            }}
          >
            <Tooltip title="附日志 / 配置 / 截图（文本类内容会随本轮诊断一并分析）">
              <Button
                size="small"
                type="text"
                loading={uploading}
                icon={<PaperClipOutlined />}
                aria-label="上传附件"
              />
            </Tooltip>
          </Upload>
        }
        header={
          <>
            {pendingFiles.length > 0 && (
              <Attachments
                className="composer-attachments"
                overflow="scrollX"
                items={pendingFiles.map((f) => ({
                  uid: f.file_id,
                  name: f.filename,
                  size: f.size,
                  status: 'done' as const,
                  mask: (
                    <Button
                      size="small"
                      shape="circle"
                      icon={<DeleteOutlined />}
                      onClick={() => removeFile(f.file_id)}
                    />
                  ),
                }))}
              />
            )}
            {atOpen && (
              /* 候选面板 UI 本体在 ./composerPanels（批H2 拆出）：DOM/aria 逐字未动，
                  选中经 onPick 分派（专家=钉扎，其余=injectAtToken 剥 @query 插标记）。 */
              <AtPanel groups={atGroups} cursor={atCur} onPick={pickAtRef} />
            )}
            {slashOpen && (
              /* onExec 回传命令定义，raw=value 在 Composer 侧拼装（与键盘 Enter 同通道）；
                  灰显点击提示文案单源 COMPACT_RUNNING_HINT（D1-M2）。 */
              <SlashPanel
                matches={slashMatches}
                cursor={slashCur}
                running={running}
                onExec={(c) => execSlash(c, value)}
                onCompactBlocked={() => message.warning(COMPACT_RUNNING_HINT)}
              />
            )}
          </>
        }
        footer={
          <ComposerFooter
            convMode={convMode}
            policyMode={policyMode}
            switching={switching}
            policySwitching={policySwitching}
            session={session}
            value={value}
            paused={paused}
            running={running}
            canPause={canPause}
            onSwitchMode={switchMode}
            onSwitchPolicy={switchPolicy}
            onStop={onStop}
            onPause={onPause}
            onResume={onResume}
            takeoverSend={takeoverSend}
          />
        }
      />
      {dragOver && <div className="composer-drop-mask">松开上传文件</div>}
    </div>
  );
}
