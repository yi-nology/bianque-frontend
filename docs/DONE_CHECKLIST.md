# DONE_CHECKLIST

每批收尾自检闸。逐项过，过不了的写进批次报告的 Concerns，不许静默跳过。

## 前端段

- [ ] 色值闸（批G1 立闸，批G1 fix 扩位，增量纪律）：`grep -rnE "#[0-9a-fA-F]{3,8}\b" src/components src/styles.css | grep -v octop-tokens` 输出不得新增行。`{3,8}` 覆盖 3 位（#fff——装配图原白底形态）到 8 位（#RRGGBBAA——TimelineChart 原 hex-alpha 拼接形态），`\b` 词界经 `-E` 与 BRE 双口径实测兼容（macOS/GNU grep）。**基线锚：2026-12-02 = 219 行**（批G1 原口径 `{6}` 计 175，扩位后重录 219，差额 44 行为 3/8 位形态首次入闸，含测试文件断言/注释）。存量白名单（历史站点）不搞大迁移，新增/触碰站点逐一收编为 `var(--fn-*)` token（单源在 `src/octop-tokens.css`，明暗双套）。`var(--fn-*, #hex)` 形式的回落值也算触碰，应去除回落。
- [ ] 硬编码色确需保留时（如取色器色板、终端仿真主题等自成体系的字面色），在批次报告 Concerns 里点名并给理由。
