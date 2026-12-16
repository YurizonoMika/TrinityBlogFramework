# 拓展程序（插件）开发指南

本文档介绍 Trinity Blog Framework 插件系统的完整开发流程：包结构、服务端沙箱 API、前端
渲染 API、扩展点、存储、安全模型与调试方法。

> 阅读前建议先看 [`README.md`](../README.md) 的「插件系统」一节了解概览。

---

## 目录

1. [核心概念](#核心概念)
2. [快速开始：最小插件](#快速开始最小插件)
3. [插件包结构](#插件包结构)
4. [`plugin.json` 字段](#pluginjson-字段)
5. [服务端 `app.js`（沙箱 API）](#服务端-appjs沙箱-api)
6. [前端 `ui.ux` / `ui.js`](#前端-uiux--uijs)
7. [扩展点详解](#扩展点详解)
8. [存储](#存储)
9. [权限与安全模型](#权限与安全模型)
10. [调试](#调试)
11. [打包与安装](#打包与安装)
12. [完整示例：便签插件](#完整示例便签插件)
13. [API 速查](#api-速查)
14. [小程序（type: miniapp）](#小程序type-miniapp)
15. [主屏幕主题](#home-theme)

---

## 核心概念

- 插件是一个 **ZIP 包**，解压后是一堆文件。
- 服务端代码 `app.js` 在 **Node `vm` 沙箱**中执行，通过全局对象 `plugin` 注册能力和读写存储。
- 前端由两部分组成：`ui.ux`（HTML 模板）与 `ui.js`（ES 模块，导出 `mount(ctx)`），渲染在独立的
  **shadow DOM** 中，因此不会污染站点样式，同时自动继承站点的 CSS 变量（跟随主题 / 动态取色）。
- 插件是**按用户安装**的：每个用户拥有自己的插件目录与存储，互不影响。

> ⚠️ 只有**管理员**可以导入、启用、以及对访客公开插件。普通用户之间的插件完全隔离。

---

## 快速开始：最小插件

创建如下目录并打包为 `hello-plugin.zip`（ZIP 内可以有一个顶层文件夹，也可以直接是文件）：

```
hello-plugin/
├── plugin.json
└── app.js
```

`plugin.json`

```json
{
  "id": "hello-plugin",
  "name": "Hello 插件",
  "version": "1.0.0",
  "description": "最小示例",
  "author": "you"
}
```

`app.js`

```js
plugin.log('hello from', plugin.id)
plugin.registerRoute('hi', (req) => ({ message: 'hi', authed: req.authed }))
```

打包：

```bash
zip -r hello-plugin.zip hello-plugin
```

在 **用户设置 → 拓展程序 → 导入插件包（.zip）** 导入，然后打开「启用」开关。插件即可通过
`GET /api/plugins/hello-plugin/call/hi` 访问。

---

## 插件包结构

```
my-plugin/
├── plugin.json     # 必需：元信息与声明的权限
├── app.js          # 普通插件和小程序必需，主屏幕主题使用 home.*
├── ui.ux           # 可选：前端 HTML 模板（渲染进 shadow root，可含 <style>）
├── ui.js           # 可选：前端逻辑（ES 模块，导出 mount(ctx)）
└── sources/        # 可选：静态资源（图片等），通过 /api/plugins/<id>/asset/<path> 访问
```

约束：

- `plugin.json` 中的 `id` 必须匹配 `^[a-z0-9][a-z0-9-]*$`（小写字母、数字、连字符）。
- 普通插件与小程序必须提供 `app.js`。主屏幕主题使用 [独立入口](#home-theme)。
- 包内路径不允许包含 `..`。

---

## `plugin.json` 字段

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | string | ✅ | 唯一标识，`^[a-z0-9][a-z0-9-]*$` |
| `name` | string | ✅ | 显示名称 |
| `type` | string |  | `plugin`（默认）、`miniapp` 或 `home-theme` |
| `version` | string |  | 语义化版本，建议每次改动都递增 |
| `description` | string |  | 简介 |
| `author` | string |  | 作者 |
| `permissions` | string[] |  | 需要的敏感能力（见下）。安装时自动授予（受安装者权限范围限制，可在管理面板撤销） |
| `minSdkVersion` | string |  | 要求的最低框架 SDK 版本（semver）。站点 SDK 低于该值时**拒绝安装/加载** |
| `capabilities` | object |  | 能力声明（信息性，供管理面板展示） |
| `api` | object[] |  | 对外 API 端点声明（见「对外 API 端点」） |

> **SDK 版本**：框架当前 SDK 版本为 `server/src/sdk.js` 导出的 `SDK_VERSION`（当前 `1.8.0`）。
> 插件用 `minSdkVersion` 声明所需的最低版本；安装（`inspect`/`import`）与运行时加载都会校验，
> 不满足时给出「需要 SDK ≥ x，当前 y」的提示并拒绝。

> **更新**：导入与已安装插件**同 `id`** 的包即视为**更新**——安装确认弹窗会显示版本变化
> （`v旧 → v新`）与「更新」标记，确认后覆盖其代码（存储与启停状态保留）。

可用权限：

| 权限 | 授予的能力 |
|---|---|
| `storage` | 服务端 `plugin.storage.*`（按用户私有）与 `plugin.shared.*`（站点级共享） |
| `net:fetch` | 服务端 `plugin.fetch()` 发起外部 HTTP(S) 请求 |
| `token` | 服务端 `plugin.token`（管理员为该插件填写的访问令牌）；对外 API 的 `auth: "token"` 也依赖它 |
| `posts:read` | 服务端 `plugin.getPosts()` 读取该用户的帖子 |
| `moments:read` | 服务端 `plugin.getMoments()` 读取该用户的动态 |
| `settings:read` | 服务端 `plugin.getSiteSettings()` / `plugin.getProfile()` |
| `notifications:send` | **声明**通知推送能力；只有声明此权限的插件会出现在「设置 → 通知」，并获得 `plugin.notify()`（全站/访客通知仅管理员插件可用） |

---

## 服务端 `app.js`（沙箱 API）

`app.js` 在 `node:vm` 沙箱中运行，**没有 `require` / `process` / 文件系统访问**，并带有执行超时。
可用的全局对象只有 `plugin` 和 `console`。

### 注册扩展能力

```js
plugin.registerRoute(name, handler)          // 自定义接口 → 前端 api.call(name)
plugin.registerApi(name, handler)            // 对外 API 端点 → /api/plugins/<id>/api/<path>
plugin.registerCardSource(id, handler)       // 数据源 → 前端 api.data(id)
plugin.registerWidget({ id, title })         // 首页小组件
plugin.registerPage({ id, title, icon })     // 独立页面 /p/<pluginId>/<id>
plugin.registerSettings({ id, title, icon, adminOnly }) // 设置项（adminOnly 时仅管理员可见）
plugin.registerNotificationSettings({ id, title, icon }) // 「设置 → 通知」里的插件通知设置浮窗
plugin.registerOverlay({ id, pages })        // 页面叠加层，pages: ['home','blog',...] 或 ['*']
plugin.registerTopbar({ id, title })         // 顶栏中央插槽
plugin.registerFooter({ id, title })         // 页脚版权栏下方插槽
plugin.registerPostModule({ id, title })     // 帖子内嵌模块
plugin.registerEditorTool({ id, label, icon, ui })// 编辑器工具栏按钮（ui:true 时点击弹出插件浮窗）
```

`handler` 签名：

- **路由**：`handler(req) => any`，`req` 结构如下：
  | 字段 | 说明 |
  |---|---|
  | `method` / `query` / `params` / `body` / `path` | 请求方法、查询参数、路由参数、请求体、路径 |
  | `authed` | 调用者是插件所属用户本人或管理员（普通访客为 `false`） |
  | `isAdmin` | 调用者是管理员（admin / super） |
  | `viewer` | 当前会话用户 `{ id, username }`，访客为 `null` |
  | `ip` | 客户端 IP（自 **SDK 1.1.0** 起提供；已启用 `trust proxy`，位于 Nginx/Caddy 后为真实 IP） |

  - 返回值会作为 `{ data: ... }` 返回给前端。
  - 旧版本框架没有 `req.ip`；依赖它的插件建议在 `plugin.json` 写 `"minSdkVersion": "1.1.0"`。
  - 访客可调用的接口务必自行校验输入类型（拒绝 `null` / 数组 / 错误类型）并限制大小，
    参见「权限与安全模型」。
- **数据源**：`handler(query) => any`，`query` 为查询字符串对象。

```js
plugin.registerRoute('greet', (req) => {
  const who = String(req.query.who || (req.authed ? 'friend' : 'guest'))
  return { hello: who }
})

plugin.registerCardSource('latest', () => plugin.getPosts({ limit: 3 }))
```

### 对外 API 端点（SDK 1.2.0+）

除了给插件自己的前端调用的 `registerRoute`，插件还可以向外部暴露 JSON API。端点在
`plugin.json` 的 `api` 中**声明**（管理员安装/管理时即可看到），并在 `app.js` 中用
`registerApi` **绑定**处理函数；未声明的处理函数会被忽略。

`plugin.json`：

```json
{
  "id": "my-plugin",
  "name": "My Plugin",
  "permissions": ["token"],
  "api": [
    { "name": "status", "path": "status", "methods": ["GET"], "auth": "public", "cors": true },
    { "name": "webhook", "path": "hooks/:source", "methods": ["POST"], "auth": "token" }
  ]
}
```

`app.js`：

```js
plugin.registerApi('status', () => ({ ok: true, at: Date.now() }))

plugin.registerApi('webhook', (req, reply) => {
  if (!req.body?.event) return reply.status(400).json({ error: 'missing event' })
  // req.params.source / req.headers / req.ip ...
  return { received: true }
})
```

请求地址为 `/api/plugins/<pluginId>/api/<path>`：

```bash
curl https://example.com/api/plugins/my-plugin/api/status
curl -X POST https://example.com/api/plugins/my-plugin/api/hooks/github \
  -H 'Authorization: Bearer <token>' -H 'Content-Type: application/json' \
  -d '{"event":"push"}'
```

- 不带 `?username=` 时，`public` / `token` 端点默认指向**站点所有者**；`owner` / `admin`
  端点指向**当前会话用户**（管理员可用 `?username=` 指定他人）。访问其他用户的公开端点时加 `?username=<用户名>`。
- `path` 支持 `:param` 路径段（值在 `req.params` 中），不允许 `..`；同一 `path` 可声明多个方法。
- `auth` 取值：

  | 值 | 说明 |
  |---|---|
  | `public` | 任何人可调用；**仍需在插件管理中开启「对访客开放」** |
  | `owner` | 插件所有者或管理员 |
  | `admin` | 仅管理员 |
  | `token` | 管理员在插件管理中填写的访问令牌，请求头 `Authorization: Bearer <token>`；`plugin.json` 必须申请 `token` 权限 |

- `owner` / `admin` 端点若通过 Cookie 会话调用，写操作仍要求 `X-Requested-With: XMLHttpRequest`
  （防 CSRF）；外部客户端请改用 Bearer 令牌。
- `cors: true` 会返回 `Access-Control-Allow-Origin: *` 并处理 `OPTIONS` 预检（不支持跨域 Cookie）。
- 返回值默认包成 `{ data: ... }`。需要自定义状态码/响应头时使用第二个参数 `reply`：
  `reply.status(201).header('X-Foo', 'bar').json(data)`，或 `reply.send(text)` / `reply.end()`。
- API 处理函数的 `req` 额外包含 `headers`（已移除 `cookie` / `authorization`）、
  `endpoint`（`{ name, path, auth }`）与 `apiAuth`。
- 公开端点没有内置限流，建议在 Nginx 或插件内自行限制请求频率。

> `api` 的合法性在安装与加载时校验；非法声明会让插件加载失败并在管理面板显示原因。
> 旧框架版本不认识 `api` 字段，因此使用该功能的插件应声明 `"minSdkVersion": "1.2.0"`。

### 站内通知（SDK 1.4.0+）

需要 `notifications:send` 权限。**插件必须在 `plugin.json` 的 `permissions` 中声明该权限**；只在管理面板临时授权而未声明，不会出现在通知设置中，`plugin.notify` 也不会注入。插件可以用 `plugin.notify()` 向访客、指定用户或所有人发送一条通知：

```js
const result = plugin.notify({
  audience: 'user',              // 'visitor' | 'user' | 'all'
  userIds: ['alice'],           // audience='user' 时必填，支持用户名或用户 id
  icon: 'star',                 // AppIcon 名称，或 /uploads/... / https://... 图片
  title: '你的抽奖已开奖',
  content: '你参与的「秋季抽奖」已经开奖，点击查看结果。',
  actions: [
    { label: '查看结果', url: '/blog/lottery-result' },
    // 也可以写 https://... 外部链接
  ],
})
// result.ids 是创建的通知 id 数组
```

- 服务端会**自动追加**一个 `kind: 'ack'` 的「我知道了」按钮；点击后该用户将通知标记为已读。`actions` 里最多再放 4 个链接按钮，`url` 只允许站内 `/...` 或 `http(s)://...`。
- `audience: 'visitor'` 只发给未登录访客；`audience: 'user'` 发给 `userIds` 中的用户；`audience: 'all'` 发给所有访客和用户。
- **管理员插件**可以发送三种通知；普通用户的插件只能发送给自己（`audience: 'user'` + 自身），避免跨用户打扰。
- 通知只在页面加载时拉取一次，不会轮询；未读通知会先以右上角横幅出现，5 秒无操作后收进顶栏通知中心。
- 用户可在「用户设置 → 通知」中关闭某个插件的通知。插件若想提供自己的通知选项，注册 `registerNotificationSettings({ id, title, icon })`，并用 `ctx.kind === 'notification-settings'` 渲染设置界面。
- 浏览器端检测到的事件（如自动播放被阻止）可以用 `api.notifyLocal()` 发一条**仅当前浏览器可见**的通知，不写入服务端：
  ```js
  api.notifyLocal({
    key: 'my-event',
    icon: 'notifications',
    title: '需要你的操作',
    content: '浏览器阻止了操作，请点击下方按钮继续。',
    actions: [{ label: '继续', kind: 'action', topic: 'my-plugin:continue' }],
  })
  // 在插件 ui.js 中监听：
  window.addEventListener('homepage:notification-action', (event) => {
    if (event.detail?.topic === 'my-plugin:continue') { /* 执行操作 */ }
  })
  ```
  - 服务端 `plugin.notify()` 的 `actions` 也支持 `kind: 'action', topic`；点击时会在页面内派发 `homepage:notification-action`，不会自动导航。
  - `api.notifyLocal()` 是浏览器本地通知，不是服务端推送，不需要 `notifications:send`，也不会出现在「设置 → 通知」的插件管理列表中。

### 通用属性 / 方法

| 成员 | 说明 |
|---|---|
| `plugin.id` | 当前插件 id |
| `plugin.manifest` | 解析后的 `plugin.json` |
| `plugin.permissions` | 已被授予的权限数组 |
| `plugin.hasPermission(name)` | 是否拥有某权限 |
| `plugin.log(...)` / `console.log(...)` | 带 `[plugin:<user>:<id>]` 前缀的日志 |

### 权限门控 API

仅在授予对应权限后才存在：

```js
// posts:read
plugin.getPosts({ all = false, limit = 20 })   // 该用户的帖子（all=true 含草稿/隐藏）
// moments:read
plugin.getMoments({ limit = 20 })
// settings:read
plugin.getSiteSettings()                        // 站点设置对象
plugin.getProfile()                             // { display_name, username, avatar, bio }
// net:fetch
plugin.fetch(url, options)                      // 仅 http(s)，禁止内网/回环地址（防 SSRF）
// token
plugin.token                                    // 管理员填写的令牌字符串
// storage（见「存储」一节）
plugin.storage.list() / stats() / read(name) / write(name, data)
plugin.storage.remove(name) / readJSON(name, fallback) / writeJSON(name, obj) / url(name)
// shared：站点级共享存储（同一插件的所有用户/访客共享，无需 url）
plugin.shared.list() / read(name) / write(name, data) / remove(name)
plugin.shared.readJSON(name, fallback) / writeJSON(name, obj)
```

> `plugin.storage` 按用户隔离（`DATA_DIR/users/<id>/plugins/<pid>/storage/`）；`plugin.shared`
> 是**整站共享**（`DATA_DIR/plugin-data/<pid>/`），适合表单数据这类需要跨用户/访客聚合的场景。

> `plugin.fetch` 会拒绝 `localhost`、内网网段、`169.254.*`（云元数据）等地址，并强制 10s 超时。

---

## 前端 `ui.ux` / `ui.js`

### `ui.ux`（模板）

- 一段 HTML，可直接包含 `<style>`。会渲染进插件的 shadow root。
- 自动继承站点 `--md-*` 设计令牌，因此自动适配主题与 Material You 动态取色。
- 支持 `{{ path.to.value }}` 插值（数据来自数据源）。
- 服务端与客户端都会**清洗模板**：`<script>`、`on*` 事件属性、`javascript:` URL 会被移除。
- 内置响应式表格样式：
  - 将多列宽表格包裹在 `<div class="table-wrap"><table>...</table></div>` 中，窄屏会自动横向滚动并保留表头不折行；
  - 管理/列表类表格可直接给 `<table>` 加 `table-cards` 类（配合单元格 `data-primary`、`data-label="列名"`、`data-actions` 属性），在窄屏（≤ 680px）会自动转为 MD3 堆叠卡片列表。

```html
<div class="card">
  <h3>{{ title }}</h3>
  <p id="body">加载中…</p>
</div>
<style>
  .card { padding: 16px; border-radius: 16px; background: var(--md-surface-container-high); }
</style>
```

### `ui.js`（逻辑）

ES 模块，导出 `mount(ctx)`；可选返回一个清理函数（组件卸载时调用）。当 `kind === 'editor-tool'`
时 `ctx.api.editor` 提供 `insert(text)`（在编辑器光标处插入）与 `close()`（关闭弹窗）。

```js
export function mount(ctx) {
  const { root, host, api, owner } = ctx
  const body = root.querySelector('#body')   // root = shadowRoot
  api.data('latest').then((posts) => {
    body.textContent = `共 ${posts.length} 篇`
  })
  return () => { /* 清理定时器 / 事件监听 */ }
}
```

`ctx`：

| 字段 | 说明 |
|---|---|
| `pluginId` | 插件 id |
| `kind` | `widget` / `page` / `module` / `overlay` / `topbar` / `footer` / `editor-tool` / `settings` / `notification-settings` |
| `id` | 当前小组件 / 页面 / 模块 / 叠加层 / 顶栏 / 页脚 / 编辑器工具 / 设置项的 id |
| `root` | shadow root（用 `root.querySelector`） |
| `host` | 外层宿主元素 |
| `owner` | 该页面所属用户名（用于跨用户场景） |
| `data` | 帖子模块的 marker 参数（`[[plugin:id/mod\|{...}]]` 里的 JSON 对象） |
| `api` | 客户端 API（见下） |

客户端 `api`：

```js
api.isAdmin                              // 当前访问者是否已登录（注意：仅表示已登录）
api.editor.insert(text) / close()        // 仅 kind='editor-tool'：插入编辑器 / 关闭弹窗
api.dialog.confirm(opts) / alert(opts)   // M3 全局对话框
api.dialog.prompt(opts)                  // 带输入框的 M3 对话框，返回 string | null
api.notifyLocal(opts)                    // 仅当前浏览器可见的站内通知（适合浏览器事件）
api.call(route, { method, body, query }) // 调用 registerRoute
api.data(source, query)                  // 读取 registerCardSource 数据源
api.storage.url(name)                    // 存储文件 URL（<img>/<audio> 直接用）
api.storage.list()                       // 文件列表（需登录且为本人/管理员）
api.storage.upload(files, onProgress)    // 上传（支持进度回调）
api.storage.replace(name, file, onProgress)
api.storage.remove(name) / removeBefore(date)
```

> `api.dialog.prompt` 支持 `title` / `message` / `placeholder` / `inputType`（`text` | `password`）/
> `value`（初始值）/ `confirmText` / `cancelText`；确定返回输入的字符串，取消返回 `null`。自 SDK 1.3.0 起提供。
>
> **网络限制**：站点使用严格的 CSP（`connect-src 'self'`），因此 `ui.js` **无法直接 `fetch` 第三方域名**。
> 需要外部数据时，请通过 `api.call()` 让服务端 `plugin.fetch()`（`net:fetch`）代取。

---

## 扩展点详解

| 扩展点 | 注册方式 | 用户如何看到 / 使用 |
|---|---|---|
| **小组件** | `registerWidget` | 首页「添加卡片」选择插件小组件，或在 拓展程序 →「提供的内容 → 小组件」点击「+」加入首页 |
| **数据源** | `registerCardSource` | 首页添加「插件数据源」卡片后选择；`ui.ux` 可用 `{{ }}` 插值 |
| **独立页面** | `registerPage` | 顶栏「页面」入口 / 直接访问 `/p/<pluginId>/<pageId>` |
| **设置项** | `registerSettings` | 统一收纳在「用户设置 → 拓展程序首选项」的多级设置页面中，点击对应插件后以 `kind='settings'` 渲染；随插件启用对当前用户可见（`adminOnly: true` 时仅管理员可见，且服务端应校验 `req.isAdmin`） |
| **通知设置** | `registerNotificationSettings` | 在「用户设置 → 通知」中为该插件显示「配置通知」按钮；点击后以 `kind='notification-settings'` 渲染插件自己的设置浮窗（仅声明 `notifications:send` 的插件会出现在该页） |
| **叠加层** | `registerOverlay` | 在匹配的页面覆盖渲染；`pages` 用路由名（`home`/`blog`/`post`/`moments`/`settings`/`user-home`/`write`/`edit`/`plugin-page`）或 `*` |
| **顶栏** | `registerTopbar` | 渲染在顶栏中央插槽 |
| **页脚** | `registerFooter` | 渲染在底部版权栏下方（`kind='footer'`） |
| **帖子模块** | `registerPostModule` | 在帖子内容中写 `[[plugin:<pluginId>/<moduleId>]]`，可带参数：`[[plugin:<id>/<mod>\|{"foo":1}]]` |
| **编辑器工具** | `registerEditorTool` | 编辑器工具栏按钮。默认插入模块标记；声明 `ui: true` 时点击弹出插件浮窗（`kind='editor-tool'`），可用 `api.editor.insert()` 插入内容后 `close()` |
| **接口** | `registerRoute` | 前端 `api.call(name)`；HTTP：`/api/plugins/<id>/call/<name>` |
| **站内通知** | `plugin.notify()` | 需要**声明** `notifications:send`；接收者在顶栏通知中心查看 |
| **静态资源** | 放在 `sources/` | `/api/plugins/<id>/asset/<path>` |

### 帖子模块

`registerPostModule({ id: 'note', title: '提示框' })` 后，在帖子正文写：

```
[[plugin:my-plugin/note]]
[[plugin:my-plugin/note|{"type":"warn","text":"注意"}]] 
```

模块的 `ui.ux` / `ui.js` 会以 `kind="module"` 渲染，插值数据为 marker 中的 props。

---

## 存储

插件存储是**按用户 + 插件**隔离的目录：

```
server/data/users/<userId>/plugins/<pluginId>/storage/
```

- **服务端**（需 `storage` 权限）：`plugin.storage.read/write/readJSON/writeJSON/remove/list/stats/url`
- **前端**：`api.storage.url(name)` 可直接用于 `<img>` / `<audio>` 的 `src`（同源 Cookie 鉴权）。

```js
// 服务端：写入 JSON
if (plugin.hasPermission('storage')) {
  plugin.storage.writeJSON('config.json', { theme: 'dark' })
}
```

> 存储大小会计入「存储空间」统计；在管理面板可单独清理。

---

## 权限与安全模型

插件系统遵循**最小权限 + 管理员审批**原则：

1. **安装 / 启用 / 对访客公开 = 仅管理员。**
   - 导入、`enabled`、`visitor`、`locked` 四个动作都要求管理员身份。
   - 管理员可在管理浮窗开启「禁止用户删除此插件」；加锁后该插件只能由管理员删除，普通用户界面不再显示删除按钮。
   - 普通用户不能自行运行或发布插件代码。
2. **按账户隔离（存储/数据/文件）。**
   - 插件的数据、存储文件与接口一律绑定到**当前会话用户**：登录用户的插件请求始终解析为他自己，**只有管理员**可以用 `?username=` 指定他人。因此一个用户**无法读取其他用户的插件存储**（即使插件已「对访客开放」）。
   - 匿名（未登录）请求才会按页面归属解析，读取该用户**已对访客开放**的插件（用于公开页面渲染）。
3. **私有与公开隔离。**
   - 未开启「对访客开放」的插件**只在插件所属用户本人的会话中渲染**。
   - 管理员或其它访客访问 `/user/某用户` 时，只会加载该用户**已公开**的插件。
   - 未公开插件的资源 / 数据 / 接口仅本人或管理员可访问。
3. **敏感能力在安装时授予（可撤销）。** `storage` / `net:fetch` / `token` / `posts:read` /
   `moments:read` / `settings:read` 对应 API 只有在插件被授予该权限后才会注入沙箱。
   - `plugin.json` 的 `permissions` 是**申请**的权限；**安装即视为批准**：安装时自动把这些权限授予该插件，
     因此插件开箱即用（例如音乐播放器安装后即可读写 `storage`）。
   - 授予范围受安装者身份限制：**管理员**可授予其申请的全部权限；**普通用户**只能授予管理员通过
     `plugin_permissions` 预先批准的权限子集。
   - 管理员仍可在插件管理浮窗中**逐项取消**授权，取消后对应 API 立即从沙箱移除。
4. **CSP。** 站点启用严格 CSP：`script-src 'self'`、`connect-src 'self'`。插件前端不得直连第三方，
   一律走服务端 `plugin.fetch`。
5. **模板清洗。** `ui.ux` 在服务端与客户端都会被清洗（移除脚本 / 事件属性 / `javascript:`）。
6. **SSRF 防护。** `plugin.fetch` 与站点取色请求都禁止访问回环 / 内网 / 云元数据地址。
7. **对外 API 端点。** 端点必须在 `plugin.json` 的 `api` 中声明；`public` 还要求「对访客开放」，
   `token` 要求 `token` 权限；`owner` / `admin` 的写操作有 CSRF 校验。

> ⚠️ **关于沙箱的诚实说明**：`app.js` 运行在 Node `vm` 中，能约束常见误用（无 `require`/`process`），
> 但**不是**强隔离的安全边界。因此「安装并启用插件」在信任模型上等同于「在服务器上运行其作者提供的代码」——
> 只应由可信管理员操作。若需运行真正不可信的插件，请改用进程级隔离方案。

---

## 调试

- 打开浏览器控制台，查看 `[plugin:<pluginId>] ui.js failed` 等日志。
- 服务端 `plugin.log(...)` 会带 `[plugin:<userId>:<pluginId>]` 前缀输出到服务器日志。
- 管理面板的插件卡片在加载失败时会显示红色错误信息（如 `plugin.json 缺失`、语法错误）。
- 修改插件文件后重新导入 / 重新启用即可刷新（运行时按目录 mtime 缓存，会自动失效）。
- 缓存：数据源 / 运行时清单有 2 秒 TTL，启用状态改变会立即失效。

---

## 打包与安装

```bash
zip -r my-plugin.zip my-plugin
```

- ZIP 内允许有一个顶层目录（会自动剥掉），也允许直接是文件。
- 路径中不能包含 `..`。
- 安装：**用户设置 → 拓展程序 → 导入插件包**。选择 ZIP 后会先弹出**确认弹窗**，展示插件
  名称 / ID / 版本 / 作者 / 说明与**申请的权限**；确认后才真正安装，并显示安装进度。安装完成后
  由管理员**启用**、按需**对访客开放**。

---

## 模块仓库

Trinity 支持从远程模块仓库获取并安装插件。管理员在「用户设置 → 插件市场」填写仓库地址；GitHub 仓库地址会自动解析为 `raw.githubusercontent.com/<owner>/<repo>/HEAD/index.json`，也可以直接填写任意公开的 `index.json` 地址。若 GitHub Raw 不可达，服务器会自动回退到 jsDelivr CDN（`cdn` / `fastly` / `gcore`），并显示实际来源。

官方模块源：`https://cdn.jsdelivr.net/gh/YurizonoMika/TrinityPlugins@latest`

源码仓库：`https://github.com/YurizonoMika/TrinityPlugins`

`index.json` 格式（`schemaVersion: 1`）：

```json
{
  "schemaVersion": 1,
  "name": "Trinity Plugins",
  "description": "模块仓库",
  "updatedAt": "2026-12-13T00:00:00Z",
  "plugins": [
    {
      "id": "my-plugin",
      "name": "我的插件",
      "version": "1.0.0",
      "type": "plugin",
      "description": "示例",
      "author": "you",
      "minSdkVersion": "1.4.0",
      "permissions": ["storage"],
      "download": "plugins/my-plugin/my-plugin-1.0.0.zip",
      "sha256": "<64 位十六进制 SHA-256>",
      "size": 12345
    }
  ]
}
```

`download` 可以是相对仓库根目录的路径，也可以是完整的公开 URL。服务器会限制索引与 ZIP 大小、校验每一跳重定向、拒绝内网地址，并在安装前校验 SHA-256；SHA 不匹配、ID 不一致或 SDK 版本不足的包都会被拒绝。

## 完整示例：便签插件

一个带服务端存储的数据源 + 保存接口 + 小组件的完整插件。

`plugin.json`

```json
{
  "id": "hello-notes",
  "name": "便签",
  "version": "1.0.0",
  "description": "带服务端存储的便签小组件",
  "author": "you",
  "permissions": ["storage"],
  "capabilities": { "widgets": true, "cardSources": true }
}
```

`app.js`

```js
// 数据源：读取便签
plugin.registerCardSource('notes', () =>
  plugin.hasPermission('storage') ? plugin.storage.readJSON('notes.json', []) : []
)

// 接口：保存便签
plugin.registerRoute('save', (req) => {
  if (!req.authed) return { ok: false, error: '需要登录' }
  const notes = Array.isArray(req.body && req.body.notes) ? req.body.notes : []
  plugin.storage.writeJSON('notes.json', notes)
  return { ok: true, count: notes.length }
})

// 小组件
plugin.registerWidget({ id: 'notes', title: '便签' })

plugin.log('hello-notes ready')
```

`ui.ux`

```html
<div class="notes">
  <h3>便签</h3>
  <ul id="list"></ul>
</div>
<style>
  .notes { padding: 16px; color: var(--md-on-surface); }
  .notes ul { margin: 8px 0 0; padding-left: 18px; }
</style>
```

`ui.js`

```js
export function mount(ctx) {
  const { root, api } = ctx
  const list = root.querySelector('#list')

  async function render() {
    const notes = await api.data('notes')
    list.textContent = ''
    for (const n of notes) {
      const li = document.createElement('li')
      li.textContent = String(n)
      list.appendChild(li)
    }
  }

  render()
  return () => {}
}
```

安装后在管理面板勾选 **storage** 权限并启用，即可在首页加入「便签」小组件。

---

## API 速查

**服务端 `plugin`**

```
id · manifest · permissions · hasPermission(p) · log(...)

registerRoute(name, handler(req))         req = { method, query, params, body, path, authed, isAdmin, viewer, ip }
registerApi(name, handler(req, reply))    # 对外 API；需在 plugin.json 的 api 中声明
                                          # req 额外含 headers / endpoint / apiAuth
                                          # reply = status/header/type/json/send/end
registerCardSource(id, handler(query))
registerWidget/Page/Overlay/Topbar/PostModule/EditorTool(def)
registerNotificationSettings({ id, title, icon })
notify({ audience, userIds, icon, title, content, actions })  # notifications:send

getPosts({all,limit})          # posts:read
getMoments({limit})            # moments:read
getSiteSettings() / getProfile()  # settings:read
fetch(url, opts)               # net:fetch（http(s)，禁内网）
token                          # token
storage.{list,stats,read,write,remove,readJSON,writeJSON,url}  # storage
```

**前端 `ctx` / `api`**

```
ctx = { pluginId, kind, id, root, host, owner, api }

api.isAdmin
api.dialog.{confirm,alert,prompt}
# notification-settings 由「设置 → 通知」的插件配置按钮打开
api.call(route, {method, body, query})
api.data(source, query)
api.storage.{url, list, upload, replace, remove, removeBefore}
api.close()          # 关闭全屏小程序壳（内嵌时无操作，SDK ≥ 1.5.0）
api.setTitle(title)  # 设置全屏壳标题（内嵌时无操作，SDK ≥ 1.5.0）
api.asset(relPath)   # 包内资产 URL（自动 rev 缓存破坏 + owner 作用域，SDK ≥ 1.7.0）
api.onBeforeClose(fn) # 注册退出守卫：返回 false 否决用户关闭（×/Esc/返回键）；
                      # 传 null 注销。api.close() 不受守卫限制（SDK ≥ 1.7.0）
```

### 深度链接与退出保护（SDK ≥ 1.7.0）

- 启动小程序会向当前 URL 追加 `?app=<id>`，可直接分享；浏览器返回键自动关闭小程序。
- 离开页面或切换用户作用域时运行中的小程序自动关闭。
- Esc 关闭壳时会避开更高层弹窗（`api.dialog.*` 打开中、或应用自身 `preventDefault` 了按键），
  并先询问 `api.onBeforeClose` 守卫——带编辑状态的应用可据此拦截误关闭。
- `[[miniapp:id|{...}]]` 的 JSON 参数支持嵌套对象（平衡括号解析），内嵌与全屏启动均生效。

---

## 小程序（type: miniapp）

> SDK ≥ **1.5.0**。小程序不是新的运行时，而是插件的一种**形态**：在 `plugin.json` 声明
> `"type": "miniapp"` 后，该插件即可作为「小程序」在帖子中以卡片嵌入、在全屏壳中启动，
> 并出现在站点「小程序」中心页。沙箱、权限、存储、备份、更新保留数据等机制与普通插件完全一致。

### manifest

```json
{
  "id": "guess-number",
  "type": "miniapp",
  "name": "猜数字",
  "version": "1.0.0",
  "minSdkVersion": "1.5.0",
  "description": "1–100 猜数字小游戏",
  "permissions": ["storage"],
  "miniapp": {
    "icon": "star",
    "accent": "#6750a4",
    "summary": "挑战最少步数，最佳纪录存在站点服务器",
    "launch": "both"
  }
}
```

| 字段 | 说明 |
|---|---|
| `type` | `"miniapp"` 声明为小程序；缺省 `"plugin"`（普通插件，行为不变） |
| `miniapp.icon` | Material 图标名（如 `star`），或包内资产路径（如 `sources/icon.svg`，含 `/` 或 `.` 即视为资产） |
| `miniapp.accent` | 可选 `#rrggbb`，卡片图标底色；缺省跟随主题 |
| `miniapp.summary` | 卡片简介；缺省用 `description` |
| `miniapp.launch` | `card`（仅内嵌展开）/ `fullscreen`（仅全屏）/ `both`（默认，两者皆可） |
| `miniapp.fullscreen` | `true` 时申请浏览器全屏支持（SDK ≥ 1.6.0）：全屏壳标题栏出现全屏切换按钮，调用 Fullscreen API 隐藏浏览器边框；不支持的环境（如 iPhone Safari）自动隐藏按钮。缺省 `false`。与 `launch: "card"` 互斥 |
| `miniapp.layout` | `"padded"`（默认，壳内留白）/ `"bleed"`（贴边占满、无内边距与外层滚动，适合画布 / 游戏类，SDK ≥ 1.7.0） |
| `miniapp.accent` | 必须为 `#rrggbb`，安装时校验 |
| `miniapp.icon` | 资产路径不得含 `..`，且安装时校验文件存在于包内 |

小程序的界面就是插件自己的 `ui.ux` / `ui.js`，以 `kind: "miniapp"` 挂载；
**无需** `registerPostModule` / `registerWidget` 等注册。

### 在帖子中嵌入

正文中写入（编辑器工具栏「小程序」按钮可一键插入）：

```text
[[miniapp:guess-number]]
[[miniapp:guess-number|{"mode":"hard"}]]
```

渲染为小程序卡片（图标 + 名称 + 简介 + 打开按钮）。`|{...}` 的 JSON 会作为 `ctx.data`
传给 `ui.js` 的 `mount(ctx)`。启动方式由 `miniapp.launch` 决定：

- `card`：点击就地在卡片内展开；
- `fullscreen` / `both`：点击打开全屏壳（顶栏含图标、标题、关闭按钮，Esc 可关闭）。

### 小程序中心页

启用且对访客开放的小程序自动出现在导航「小程序」（`/miniapps`，支持 `?username=` 按用户浏览）。
未启用 / 未对访客开放的小程序不会出现在访客的中心页与帖子卡片中（显示不可用占位）。

### 全屏壳 API

```js
export function mount(ctx) {
  ctx.api.setTitle('猜数字 · 第 3 局')  // 更新全屏壳标题
  // …游戏结束：
  ctx.api.close()                       // 关闭全屏壳
}
```

两者在内嵌（卡片展开 / 编辑器预览）时为无操作，可安全调用。

### 数据持久化

与普通插件相同：服务端 `plugin.storage.readJSON / writeJSON`（需 `storage` 权限），
前端经 `registerRoute` + `api.call` 读写。完整可运行示例见 `examples/guess-number/`
（服务端保存最佳纪录，前端 `api.call` 提交成绩、`api.dialog.alert` 庆祝新纪录）。

### 信任模型

小程序沿用插件的信任模型：**导入 / 启用 / 对访客公开仅管理员可操作**，服务端代码在
`vm` 沙箱中执行（非强隔离边界），前端 `ui.js` 与站点同源。请只安装可信来源的小程序包。

---

> 本指南随插件系统一起以 **AGPL-3.0-or-later** 授权。示例插件见仓库 `examples/` 目录。
>
> 进阶参考：`examples/interactive-form`（互动表单）演示了 **编辑器工具浮窗**（`ui: true` + `api.editor`）、
> **帖子模块传参**（`ctx.data`）、以及 **站点级共享存储**（`plugin.shared`）的完整用法；
> `examples/web-embed`（内嵌网页）演示了**帖子内嵌 iframe**（需站点 CSP 允许 `frame-src`）与
> 加载前征询访问者的模式；`examples/public-api`（对外 API）演示了 `public` / `owner` / `admin` /
> `token` 四种端点、CORS 预检与 `reply` 自定义响应。


<a id="home-theme"></a>

## 主屏幕主题

SDK 1.8.0 起，管理员可以为指定账户安装多个主屏幕主题。用户在「用户设置 → 个人资料 → 主屏幕主题」中选择一个样式并保存资料，也可随时选回「默认布局」。站长的选择同时应用于 `/` 和自己的 `/user/:username`。博客、动态、设置页及原有主题选择保持独立。

### 制作与安装

将文件放在 ZIP 根目录或同一个顶层目录中。[远山](./interactive-home/) 演示自定义 HTML、CSS、JS 和卡片外框，[纸页](./home-theme-example/) 演示保留原生主页结构的纯 CSS 主题。

| 文件 | 用途 |
|---|---|
| `plugin.json` | 必需。声明 `"type": "home-theme"`、`id`、`name` 和 `"minSdkVersion": "1.8.0"`；可选 `"homeTheme": { "chrome": "immersive" }` 隐藏主页顶栏与页脚 |
| `home.html` | 可选的 HTML 片段，最大 512 KiB |
| `home.css` | 可选的样式表，最大 256 KiB |
| `home.js` | 可选的浏览器 ES 模块，最大 1 MiB，导出 `mount(ctx)` |
| `cards.css` | 可选的组件适配样式表，最大 128 KiB。自动注入主屏幕内各内置卡片与插件小组件（含插件 Shadow DOM，支持 `@container` 与 `:host([data-in-home-theme])`） |
| `sources/` | 图片、字体、可从 `home.js` 相对导入的 JS 模块等资源 |

三个 `home.*` 文件至少提供一个，使用 UTF-8 编码。主屏幕主题使用自己的入口，无需 `app.js`、`ui.js` 或 `ui.ux`，不提供服务端权限与 API 注册。

在项目根目录打包示例：

```sh
(cd docs/interactive-home && zip -r ../../horizon-home.zip plugin.json home.html home.css home.js sources)
zip -j folio-home.zip docs/home-theme-example/plugin.json docs/home-theme-example/home.css
```

在「用户设置 → 拓展程序」选好管理对象，导入 ZIP 并启用。发布到模块仓库时把条目放在 `index.json` 的 `plugins` 数组中，条目和包内的 `type` 都填 `home-theme`。

- 默认仅账户本人能看到所选样式。管理员开启「对访客开放」后，其他登录用户及匿名访客也能看到。
- 停用时暂时使用默认布局，重新启用后恢复选择。删除插件会清除该账户的选择。
- 选择保存在用户设置的 `homepage.homeThemeId` 中。更新横幅时可以省略此字段，传空字符串可恢复默认布局。

### 自定义主页结构与交互

只要包含 `home.html` 或 `home.js`，主题就接管主页内容区。顶栏、页脚与编辑布局入口由框架提供。进入编辑模式时会卸载主题并显示原生编辑器，完成后使用最新卡片数据重新挂载。初始化报错、脚本缺少 `mount` 或未生成内容时会回退到原生主页。

**仅安装可信主题。** 与普通插件的前端脚本一样，`home.js` 在访问者的浏览器里以本站权限运行。Shadow DOM 用来隔离样式，无法限制脚本访问外部 DOM 或以当前登录身份调用同源接口。站点的内容安全策略仍然生效。请先审查代码再向访客开放。

框架先用 DOMPurify 清洗 `home.html` 并放入 Shadow DOM，再调用脚本。请将样式写入 `home.css`，将事件处理写入 `home.js`。HTML 里的脚本、事件属性和样式标签会被移除。用 `<img data-asset="sources/cover.svg" alt="">` 引用包内图片。自定义模式下，CSS 可以使用 `:host`、`::slotted(...)`、`@keyframes` 和站点的 `--md-*` 变量。

`home.html` 示例：

```html
<h1></h1>
<button type="button">切换排列</button>
<section><slot name="cards"></slot></section>
```

`home.css` 示例：

```css
:host { display: block; padding: 24px }
section { display: grid; gap: 16px }
section.grid { grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)) }
::slotted(.card-shell) { min-width: 0 }
```

`home.js` 示例：

```js
export function mount({ root, profile, signal }) {
  root.querySelector('h1').textContent = profile.display_name
  root.querySelector('button').addEventListener('click', () => {
    root.querySelector('section').classList.toggle('grid')
  }, { signal })
}
```

**脚本接口**　`mount(ctx)` 可以是异步函数，也可以返回一个清理函数。离开主页、切换账户或进入布局编辑时，框架会中止 `signal` 并调用清理函数。定时器和外部订阅请自行释放。异步操作完成后先检查 `signal.aborted`。

| ctx 字段 | 含义 |
|---|---|
| `root`、`host` | 当前 ShadowRoot 及宿主元素。仅有 JS 时可以直接在 `root` 内创建整页 |
| `owner`、`profile`、`homepage`、`site` | 主页所属用户名、公开资料、个人横幅设置、站点公开配置 |
| `cards`、`posts`、`moments`、`miniapps`、`plugins` | 按顺序排列的可见卡片、公开文章、近期动态、可用小程序及已启用插件元信息（含 `pages` / `widgets` / `cardSources`） |
| `canEdit`、`viewer`、`openEditMode()` | 当前访客是否有权编辑主页布局、当前登录用户资料、触发进入原生布局编辑器 |
| `options`、`saveOptions(next)` | 当前用户保存的该主题配置对象，以及持久化保存配置的异步方法（需 `canEdit`） |
| `launchMiniapp(id, data?)` | 直接全屏/卡片启动已启用的小程序（返回是否找到并启动） |
| `asset('sources/文件名')` | 生成带账户与版本信息的包内资源 URL |
| `navigate('/blog')` | 通过 Vue Router 进行站内导航 |
| `signal` | 本次挂载的 AbortSignal，可用于 fetch 和事件监听 |

**复用原生内容**　主题可完全自行绘制页面，也可按需插入以下原生插槽。脚本动态创建的插槽同样有效。每张卡片优先匹配正文插槽，其次是整卡插槽，最后是集合插槽。

| 插槽名称 | 内容 |
|---|---|
| `banner` | 原生欢迎横幅 |
| `cards` | 未被单独指定的可见卡片，保留默认外框 |
| `card-<id>` | 指定的完整卡片 |
| `body-<id>` | 仅嵌入卡片内容，可自行设计标题、外框与交互 |

用 `ctx.cards` 中的实际 ID 设置 `slot.name = 'body-' + card.id`。完整示例见 [远山的 home.js](./interactive-home/home.js)。使用 `textContent` 渲染来自用户的数据，避免把未清洗的内容拼接进 HTML。

### 纯 CSS 模式

只提供 `home.css` 时保留原生主页结构。

框架自动将样式限定在当前主页的 CSS `@scope` 中。直接使用 `:scope` 指向主页根节点，利用 CSS Grid 或 Flex 改变布局。建议在选择器前加 `:scope`，以覆盖组件的默认样式。支持普通样式规则和 `@media`、`@supports`、`@container` 等条件规则。请勿声明全局字体、动画、导入或其他全局规则。浏览器不支持原生 `@scope` 或样式表无法挂载时会保留默认布局。

| 选择器 | 用途 |
|---|---|
| `:scope.home`、`:scope[data-editing]` | 主页根节点、编辑布局状态 |
| `.banner`、`.banner-inner`、`.banner-copy`、`.banner-portrait` | 横幅、内部容器、文案、头像区 |
| `.home-body`、`.section-bar`、`.card-grid` | 主页内容、标题栏、卡片网格 |
| `.card-shell`、`.card-head`、`.head-icon`、`.card-title`、`.card-body` | 卡片外框、头部、图标、标题、内容 |
| `[data-card-type="posts"]`、`[data-card-width="full"]` | 按卡片类型和宽度分别设置样式 |

```css
:scope .card-shell {
  border: 1px solid var(--md-outline-variant);
  border-radius: 16px;
  box-shadow: none;
}
:scope [data-card-type="posts"] .card-head { color: var(--md-primary) }
@media (min-width: 1100px) {
  :scope .card-grid { grid-template-columns: repeat(3, minmax(0, 1fr)) }
}
```

卡片顺序、宽度和可见性仍由框架管理。请保留编辑按钮、拖拽反馈和移动端布局。插件小组件的外框可直接设置样式，Shadow DOM 内部样式可通过继承的 CSS 变量调整。
