// @ 资源引用单源（批D2，对标 spec dialog-zcode-alignment §3.2 + LoopForge @ 搜索对齐）：
// 多类资源候选的数据组装、分组过滤与 [@type:name] 纯文本标记的注入/反解都在这里维护，
// Composer 只补 UI 面（分组 listbox + 键盘导航 + 专家钉扎分派）。
//
// 数据纪律（沿用现名册底账）：
// · 惰性加载——首次 @ 才取数（ensureAtResources），各端点并行打一次进模块缓存；
// · 失败静默降级——任一源挂掉只少一组候选（专家名册照常），不炸输入台；失败源
//   不落缓存，下次 ensure（用户再 @ 即触发）只重试失败部分，成功源不重复拉取
//   （批D2 fix I-1：首载撞瞬时抖动不许把空清单永久化）；
// · 每组封顶 8（沿用现名册 ≤8 纪律）；知识文档走服务端分页取最近 200 条（生产语料
//   已到 5998 篇，全量直返实测 5.5s/1.4MB，见 api/knowledge.ts 批次四百四十九注记）。
//
// 标记纪律（spec §3.2 明文形态）：chip 以 `[@type:name]` 纯文本进输入框，不做
// contentEditable、发送面零转换、发送前不校验资源存在性（后端注入语义挂账）。
// 名段不可含空白/括号/@（AT_NAME_SAFE_RE 前置闸 + AT_TOKEN_RE 反解同口径）——
// 不安全名不进候选、不注入（宁窄勿吞）。专家仍是钉扎语义（批次255）：选中走
// setSessionPinned，不插标记——Composer 分派，本模块只给候选。
import { suggestHosts } from '../../api/hosts';
import { listChains } from '../../api/chains';
import { listKnowledgeDocs } from '../../api/knowledge';
import { listAutomations } from '../../api/automations';
import { listExperts, type ExpertView } from '../../api/experts';
import { listSkills } from '../../api/inventory';
import { listRequirements } from '../../api/requirements';
import { listSessions } from '../../api/sessions';
import { useAssetScopeStore } from '../../store/assetScopeStore';

// 资源类型：expert 保留在联合里（AtRef/分组面统一形态），但专家不走 chip 注入。
export type AtRefType =
  | 'host' | 'cluster' | 'chain' | 'knowledge' | 'automation' | 'skill' | 'expert'
  | 'requirement' | 'run';

// 单条候选：name=标记名段（写入 [@type:name]），label=展示名，hint=辅助文案（可省）。
export interface AtRef {
  type: AtRefType;
  name: string;
  label: string;
  hint?: string;
}

// 面板分组：label 为组头文案；items 已过滤并封顶。
export interface AtGroup {
  type: AtRefType;
  label: string;
  items: AtRef[];
}

// 组序（批D2）：专家在上（@ 的既有心智——批255 只有专家；扩组不挪它），其余按
// 主机/集群/故障链/知识/自动化排（目标面 → 编排面 → 语料面 → 任务面）。
const AT_GROUP_ORDER: { type: AtRefType; label: string }[] = [
  { type: 'expert', label: '执行专家' },
  { type: 'host', label: '主机' },
  { type: 'cluster', label: '集群' },
  { type: 'chain', label: '故障链' },
  { type: 'knowledge', label: '知识文档' },
  { type: 'skill', label: '技能' },
  { type: 'automation', label: '定时任务' },
  // LoopForge @ 搜索对齐：需求 / 运行（后端 mention 词表 requirement|run 注入摘要）
  { type: 'requirement', label: '需求' },
  { type: 'run', label: '运行' },
];

// 每组候选封顶（沿用现名册 ≤8 纪律）。
const AT_GROUP_CAP = 8;

// 标记名段安全字符：非空白、非括号、非 @（与 AT_TOKEN_RE 名段同口径——前置闸与
// 反解必须一致，否则会出现「注入了但回显解析不出」的裂缝）。
const AT_NAME_SAFE_RE = /^[^\s[\]@]+$/;

// 标记反解（回显 chip / 后续发送前校验用）：`[@type:name]`，type 收口小写字母，
// 名段不收空白/括号/@（不可嵌套、不可含空格的边界写死在字符类里）。/g 供全文
// matchAll；matchAll 内部克隆正则，共享常量不串位。
export const AT_TOKEN_RE = /\[@([a-z]+):([^\s[\]@]+)\]/g;

// ── 数据源组装（惰性 + 缓存 + 静默降级）─────────────────────────────────

// 知识文档取数页宽（最近 200 条，updated_at 降序）：@ 提及大概率落在近期语料；
// 5998 篇全量直返会把输入台拖死（批次四百四十九实测），页宽即上限。
const KNOWLEDGE_PAGE_SIZE = 200;

// 模块缓存：只落**成功源**——失败源不落缓存，下次 ensure 自动重试（批D2 fix I-1：
// 首载撞瞬时抖动不许把「空清单」永久化成整页缺席；成功源保持缓存不重复拉取）。
interface AtResourceIndex {
  hosts?: { host: string; source: string }[];
  clusters?: string[];
  chains?: { slug: string; name: string; description: string; enabled: boolean }[];
  knowledge?: { path: string; name: string; title: string; source: string }[];
  automations?: { id: string; title: string; host: string; cluster: string }[];
  skills?: { name: string; description: string; source: string; mode: string }[];
  requirements?: { id: number; title: string; status: string; priority: string }[];
  runs?: { sessionId: string; title: string; caseId: string; status: string; host: string }[];
  experts?: ExpertView[];
}
let index: AtResourceIndex = {};
let inflight: Promise<void> | null = null;

// 首次 @ 取数；此后只补缺失/失败源（成功源缓存命中零请求）。失败吞错且不落缓存
// ——静默降级（该组本轮不出，专家照常）+ 下次 ensure（用户再 @ 即触发）重试。
export function ensureAtResources(): Promise<void> {
  if (!inflight) {
    const cycle = Promise.all([
      index.hosts
        ? Promise.resolve()
        : suggestHosts()
            .then((v) => {
              index.hosts = v?.hosts ?? [];
              index.clusters = v?.clusters ?? [];
            })
            .catch(() => undefined),
      index.chains
        ? Promise.resolve()
        : listChains()
            .then((v) => {
              index.chains = (v?.chains ?? []).map((c) => ({
                slug: c.slug, name: c.name, description: c.description, enabled: c.enabled,
              }));
            })
            .catch(() => undefined),
      index.knowledge
        ? Promise.resolve()
        : listKnowledgeDocs(1, KNOWLEDGE_PAGE_SIZE)
            .then((v) => {
              index.knowledge = (v?.docs ?? []).map((d) => ({
                path: d.path, name: d.name, title: d.title, source: d.source,
              }));
            })
            .catch(() => undefined),
      index.automations
        ? Promise.resolve()
        : listAutomations()
            .then((v) => {
              index.automations = (v?.automations ?? []).map((a) => ({
                id: a.id, title: a.title, host: a.host, cluster: a.cluster,
              }));
            })
            .catch(() => undefined),
      index.experts
        ? Promise.resolve()
        : listExperts()
            .then((v) => {
              index.experts = v?.experts ?? [];
            })
            .catch(() => undefined),
      index.skills
        ? Promise.resolve()
        : listSkills()
            .then((v) => {
              index.skills = (v?.skills ?? []).map((sk) => ({
                name: sk.name, description: sk.description, source: sk.source, mode: sk.mode,
              }));
            })
            .catch(() => undefined),
      index.requirements
        ? Promise.resolve()
        : listRequirements({ limit: 50 })
            .then((v) => {
              index.requirements = (v?.items ?? []).map((r) => ({
                id: r.requirement_id, title: r.title, status: r.status, priority: r.priority,
              }));
            })
            .catch(() => undefined),
      index.runs
        ? Promise.resolve()
        : listSessions({ limit: 50 })
            .then((v) => {
              index.runs = (v?.items ?? []).map((s) => ({
                sessionId: s.session_id, title: s.title, caseId: s.case_id, status: s.status, host: s.host,
              }));
            })
            .catch(() => undefined),
    ]).then(() => {
      inflight = null; // 结算即解锁：下次 ensure 只重试缺失/失败源
    });
    inflight = cycle;
  }
  return inflight;
}

// 测试复位（生产路径不调用）：清模块缓存与 inflight，用例间互不串缓存。
export function resetAtResourcesForTest(): void {
  index = {};
  inflight = null;
}

// 单类型候选装配（原始数据 → AtRef；enabled/可用面过滤在此收口）。源未取到
// （未加载或上次失败待重试）=空清单 → 该组不出。
function refsOfType(type: AtRefType): AtRef[] {
  switch (type) {
    case 'expert': {
      // 批次255 底账原样：enabled 过滤 + 可用面 effective_enabled（批 680；可用面
      // 未加载（surface=null）不拦——服务端绑定校验仍是最终闸，避免拖慢输入台）。
      const itemOf = useAssetScopeStore.getState().itemOf;
      return (index.experts ?? [])
        .filter((e) => e.enabled)
        .filter((e) => {
          const it = itemOf('experts', e.slug);
          return !it || it.effective_enabled;
        })
        .map((e) => ({ type, name: e.slug, label: e.name, hint: e.pack !== '_shared' ? e.pack : undefined }));
    }
    case 'host':
      return (index.hosts ?? []).map((h) => ({ type, name: h.host, label: h.host, hint: h.source }));
    case 'cluster':
      return (index.clusters ?? []).map((c) => ({ type, name: c, label: c }));
    case 'chain':
      return (index.chains ?? [])
        .filter((c) => c.enabled)
        .map((c) => ({ type, name: c.slug, label: c.name, hint: c.description || undefined }));
    case 'knowledge':
      return (index.knowledge ?? []).map((d) => ({ type, name: d.path, label: d.title, hint: d.source }));
    case 'skill':
      // 技能组（M2b，与后端 mention 词表 skill|knowledge|file|requirement|run 对齐；
      // file/知识自由查询靠手输标记）：name=技能 slug（后端 Library.Get 全文注入）。
      return (index.skills ?? []).map((sk) => ({
        type,
        name: sk.name,
        label: sk.name,
        hint: sk.description || sk.source || undefined,
      }));
    case 'automation':
      return (index.automations ?? []).map((a) => ({
        type,
        name: a.id,
        label: a.title,
        hint: a.host || a.cluster || undefined,
      }));
    case 'requirement':
      return (index.requirements ?? []).map((r) => ({
        type,
        name: String(r.id),
        label: r.title,
        hint: `#${r.id} · ${r.status} · ${r.priority}`,
      }));
    case 'run':
      return (index.runs ?? []).map((s) => ({
        type,
        name: s.sessionId,
        label: s.title || s.caseId || s.sessionId,
        hint: `${s.status}${s.host ? ` · ${s.host}` : ''}`,
      }));
  }
}

// 分组候选：按 query 过滤（name/label 包含，大小写不敏感）+ 每组封顶 8 + 空组不出现。
// 未加载/全源未取到时自然返回空数组——面板不闪错，等 Composer 的加载回调再渲染。
export function buildAtGroups(query: string): AtGroup[] {
  const q = query.trim().toLowerCase();
  return AT_GROUP_ORDER.map(({ type, label }) => ({
    type,
    label,
    items: refsOfType(type)
      // 标记安全名前置闸：含空白/括号/@ 的名进不了 [@type:name]（注入必回不来）。
      .filter((r) => AT_NAME_SAFE_RE.test(r.name))
      .filter((r) => !q || r.name.toLowerCase().includes(q) || r.label.toLowerCase().includes(q))
      .slice(0, AT_GROUP_CAP),
  })).filter((g) => g.items.length > 0);
}

// ── chip 注入（剥 @query 插标记，发送面零转换）───────────────────────────

// 把输入尾部正在敲的 @query 剥掉，换成 `[@type:name]` 纯文本标记（spec §3.2 明文
// 形态）。只在「尾部确有 @query」时注入（与 Composer 弹层打开态同口径——批255 的
// 剥离纪律就是尾部匹配）；名段不安全（空白/括号/@）同样原文返回——宁窄勿吞，
// 绝不插一个反解不回的标记。
export function injectAtToken(text: string, ref: AtRef): string {
  if (!AT_NAME_SAFE_RE.test(ref.name)) return text;
  if (!/(?:^|\s)@[^\s@]*$/.test(text)) return text;
  const stripped = text.replace(/@[^\s@]*$/, '').trimEnd();
  const token = `[@${ref.type}:${ref.name}]`;
  return stripped ? `${stripped} ${token}` : token;
}
