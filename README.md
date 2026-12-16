# Socoachrates — 口袋哲学家（纯前端聊天 Bot）

一个"会追问、会给论证框架、会按维度打分"的 AI 论证陪练网站——**口袋哲学家**。信条：**我不给你答案，我陪你把它想清楚。**

**纯前端架构**：没有后端。浏览器直连你自己的 OpenAI 兼容 API（DeepSeek、Moonshot、OpenAI 等），
内置 Socoachrates skill 在浏览器侧注入 system prompt，密钥只存在你自己的浏览器 localStorage。

- **前端**：Vite + React（`client/`），构建产物可部署到任意静态托管（Netlify / Vercel / GitHub Pages / 任意静态服务器）
- **内置 Skill**：`skill/system_prompt.md`（完整人设与规则，注入每条对话的 system prompt）；`skill/rules.md` 为规则精简版，供人工验收对照
- **单文件预览版**：工作区根目录的 `preview.html`，双击即可打开（skill 全文已内嵌）

## 功能

1. **填写自己的 API**：设置里填 Base URL + API Key + 模型名（任何 OpenAI 兼容接口）。密钥只保存在本浏览器 localStorage。
2. **未检测到 API 时自动提示**：首次打开自动弹出设置弹窗；聊天区常驻橙色提示条，点击直达设置；发送时若仍未配置会再次弹出。
3. **内置 Socoachrates skill**：`client/src/skill.md`（由 `scripts/sync-skill.mjs` 从 `skill/system_prompt.md` 同步）在每次请求时注入 system 消息，用户界面上不展示 skill 内容。
4. **聊天记录持久化**：全部会话与消息存浏览器 IndexedDB，刷新不丢。
5. **侧边栏历史会话**：按更新时间排序，点击可回顾任意历史会话并**带着完整上下文继续聊**（自动携带最近 20 轮）。
6. **流式输出**：回复逐字输出，可随时点"停止"。
7. **生成参数**（来自 `recommended_config.json`）：temperature 0.3、top_p 0.9、max_tokens 2048、上下文 20 轮。

## 快速开始

```bash
npm run setup      # 安装依赖（首次）
npm run dev        # 启动开发服务器 http://localhost:5173
```

生产构建 / 本地预览：

```bash
npm run build      # 产物在 client/dist/（base: './'，可放任意静态目录）
npm run preview    # 本地预览构建产物
```

修改 skill 后：

```bash
npm run sync-skill   # 同步 skill/system_prompt.md → client/src/skill.md
npm run build        # 重新构建
npm run build-preview # （可选）重新生成根目录的 preview.html（内嵌 skill 全文）
```

## 目录结构

```
socoachrates-bot/
├── skill/                 # Socoachrates skill（权威源，与工作区根目录的同名文件保持一致）
│   ├── system_prompt.md   # 注入对话的完整 system prompt
│   └── rules.md           # 规则精简版（验收用）
├── client/                # Vite + React 前端（纯前端，无后端）
│   ├── public/coach_profile.jpg  # 头像
│   └── src/
│       ├── App.jsx        # 会话/消息/流式状态管理 + 未配置 API 提示
│       ├── db.js          # IndexedDB 封装
│       ├── api.js         # 浏览器直连 API（SSE 流式解析 + skill 注入）
│       ├── skill.js / skill.md   # 内置 skill（sync-skill 生成）
│       ├── settings.js    # API 配置读写（localStorage）
│       └── components/    # Sidebar / ChatView / MessageBubble / SettingsModal
└── scripts/
    ├── sync-skill.mjs     # skill → client/src/skill.md
    └── build-preview.mjs  # skill 全文注入根目录 preview.html
```

## 注意事项

- **API Key 的存储**：保存在浏览器 localStorage，仅由你的浏览器直连 API 时使用；请勿在共用电脑上保存密钥。
- **CORS 限制**：部分服务商不允许浏览器跨域直连（会报"无法连接到 API"）。DeepSeek 等多数 OpenAI 兼容服务允许浏览器调用；若你的服务商不允许，需要换接口或自行部署一个简单的转发代理。
- **更新 skill**：编辑 `skill/system_prompt.md` 后执行 `npm run sync-skill && npm run build`。
- **上下文**：每轮只携带最近 40 条消息（20 轮），更早的历史留在 IndexedDB 可随时回看。
