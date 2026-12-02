// 发送管线单源（批H2 自 Composer.tsx 拆出）：输入历史（localStorage 翻查账本）与
// 提交管线（send/takeover 共用一条：文本 trim → 附件 file_ids 收集 → 发送即消费草稿
// → 失败回退保留文本与草稿 → 成功清附件 + 入史）。函数体逐字未动——由组件内联闭包
// 改为「deps 对象 + 工厂」形态，行为等价（组件每次 render 以当帧 value/pendingFiles
// 重建管线，与原闭包捕获当帧状态同语义）。草稿读写的键格式单源在 utils/composerDraft
//（批E2），此处只按同一纪律调用。
import type { UploadFileView } from '../../api/files';
import { writeDraft } from '../../utils/composerDraft';

// 输入历史（批三百，octop 对标 ↑/↓ 翻查）：会话级 localStorage——发出的输入按序入史
//（相邻重复去重，封顶 50 条）；空输入 ↑ 回翻最近一条、继续 ↑ 更早、↓ 前翻，翻过
// 最新一档即退出翻查回空。非空输入不动 ↑/↓（翻查不顶掉编辑中的草稿——宁窄勿吞）；
// 斜杠/@ 候选弹层打开时让位（弹层内导航语义优先）。
const HIST_KEY = (sid: string) => `bq-composer-hist:${sid}`;
const HIST_CAP = 50;

export function readHistory(sid?: string): string[] {
  if (!sid) return [];
  try {
    const raw = localStorage.getItem(HIST_KEY(sid));
    const arr: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return []; // 隐私模式等不可用：历史降级不炸输入台
  }
}
function pushHistory(sid: string | undefined, text: string): void {
  if (!sid || !text) return;
  try {
    const hist = readHistory(sid);
    if (hist[hist.length - 1] === text) return; // 相邻重复不入史
    localStorage.setItem(HIST_KEY(sid), JSON.stringify([...hist, text].slice(-HIST_CAP)));
  } catch {
    /* 同上，静默降级 */
  }
}

// 提交回调形状（与 Composer 的 onSubmit/onTakeover 同型）：返回 false=注入失败，
// 文本与待发附件保留重试；void/Promise<void>=旧式无判据回调，按成功处理。
type SendFn = (t: string, fids: string[]) => Promise<boolean> | boolean | void;

// 发送管线 deps：组件每次 render 传入当帧状态快照（读值）与 setState 封装（写值），
// 语义同原内联闭包对当帧 render 状态的捕获。
export interface ComposerSendDeps {
  sessionID: string | undefined;
  value: string; // 当前输入（当帧渲染值，send 内 trim 判空）
  setValue: (v: string) => void;
  pendingFiles: UploadFileView[]; // 待发附件（发送时取 file_ids 随提交下发）
  clearPendingFiles: () => void;
  // 成功入史后同步组件侧翻查态：histRef 重读本会话历史 + 退出翻查（setHistIdx(-1)）。
  syncHistory: () => void;
}

// 发送管线工厂：send（常规提交）与 takeover（接管重启）共用同一函数体——双方只差
// 传入的提交回调（onSubmit / onTakeover）。返回 false（注入失败）时保留输入与待发
// 附件——长故障描述打两遍是真痛苦。
export function createComposerSend(deps: ComposerSendDeps): (fn?: SendFn) => void {
  const { sessionID, value, setValue, pendingFiles, clearPendingFiles, syncHistory } = deps;
  return (fn?: SendFn) => {
    const text = value.trim();
    if (!text || !fn) return;
    const fids = pendingFiles.map((f) => f.file_id);
    setValue('');
    writeDraft(sessionID, ''); // 发送即消费草稿（失败回退保留文本时下面重写）
    void Promise.resolve(fn(text, fids)).then((ok) => {
      if (ok === false) {
        setValue(text);
        writeDraft(sessionID, text);
        return;
      }
      clearPendingFiles();
      pushHistory(sessionID, text); // 成功才入史（失败文本仍留在输入台，不算「发出过」）
      syncHistory();
    });
  };
}
