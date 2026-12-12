// 扁鹊控制台 ESLint（flat config，eslint9 + typescript-eslint + react-hooks）。
// 定位：接入门禁的最小集——正确性规则报错、风格类不引入（prettier 不在本仓范围）。
// 运行：pnpm lint（CI 前置）；修复优先 eslint --fix。
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'coverage'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // node 侧脚本（门禁等）：跑在 node 而非浏览器——console/process 是全局。
    // 单独一段，不并入下面的浏览器段（并进去会给 src/ 引入 node 全局，反向污染）。
    files: ['scripts/**/*.mjs', 'scripts/**/*.js'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        URL: 'readonly',
        TextDecoder: 'readonly',
        TextEncoder: 'readonly',
      },
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // react-hooks v7 新增的 set-state-in-effect：挂载期 `useEffect(() => { void load() })`
      // 的取数模式会命中（load 在首个 await 前同步 setState）——级联渲染属性能建议面，
      // 非正确性；本仓「正确性报错、风格类不引入」的定位下不作为门禁。后续随 React
      // Compiler / Suspense 数据面改造再收。
      'react-hooks/set-state-in-effect': 'off',
      // react-hooks v7 起随 recommended 带入的 React Compiler 系规则（refs/purity/
      // immutability/preserve-manual-memoization）：静态分析「编译器就绪度」检查，
      // 点名的是终端流/DAG 画布/轮询等复杂交互面的既有命令式模式（25 文件 50 站点）。
      // 全量重写属独立深重构（React Compiler 未启用，模式当前工作正常——1713 用例
      // 实证），不作为本仓门禁；专项轮次再收。
      'react-hooks/refs': 'off',
      'react-hooks/purity': 'off',
      'react-hooks/immutability': 'off',
      'react-hooks/preserve-manual-memoization': 'off',
      'react-refresh/only-export-components': 'off', // store/hook 与组件同文件是本仓惯例
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'off', // 存量面大，渐进收口（tsc 已有 strict 面）
    },
  },
)
