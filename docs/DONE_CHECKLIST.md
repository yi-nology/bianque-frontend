# DONE_CHECKLIST

每批收尾自检闸。逐项过，过不了的写进批次报告的 Concerns，不许静默跳过。

## 前端段

- [ ] 色值闸（批G1 立，增量纪律）：`grep -rn "#[0-9a-fA-F]\{6\}" src/components src/styles.css | grep -v octop-tokens` 输出不得新增行——存量白名单（历史站点）不搞大迁移，新增/触碰站点逐一收编为 `var(--fn-*)` token（单源在 `src/octop-tokens.css`，明暗双套）。`var(--fn-*, #hex)` 形式的回落值也算触碰，应去除回落。
- [ ] 硬编码色确需保留时（如取色器色板、终端仿真主题等自成体系的字面色），在批次报告 Concerns 里点名并给理由。
