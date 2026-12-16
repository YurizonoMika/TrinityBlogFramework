# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 与 [语义化版本](https://semver.org/lang/zh-CN/)。

## [1.8.0] - 未发布

- 新增「主屏幕主题」插件分类，支持使用 HTML、CSS 和 JavaScript 自定义个人主页和卡片，兼容纯 CSS 主题。拓展程序和插件市场均可筛选此分类。
- 在个人资料中选择主页样式，沿用插件的用户归属和访客可见性。附带[远山交互示例](./docs/interactive-home/)和[纸页样式示例](./docs/home-theme-example/)。

## [1.7.3] - 2026-12-13

与插件 SDK / API 版本 **1.7.3** 对齐。

### 新增

- 插件市场支持安装与更新**主题**：官方仓库新增 4 个主题，市场支持按「主题」筛选、预览与安装。
- 主题安装同样校验索引、SHA-256、主题 ID 与 SDK 版本；主题为全站安装，不区分用户。

### 变更

- 官方模块源改为 jsDelivr `@latest`：`https://cdn.jsdelivr.net/gh/YurizonoMika/TrinityPlugins@latest`，确保能获取到仓库最新发布标签。
- 已保存旧 GitHub 官方地址或 jsDelivr `@main` 地址的站点会自动迁移到新默认源。

## [1.7.2] - 2026-12-13

与插件 SDK / API 版本 **1.7.2** 对齐。

### 变更

- 官方插件源默认改为 jsDelivr 镜像：`https://cdn.jsdelivr.net/gh/YurizonoMika/TrinityPlugins@main`，避免部分服务器无法访问 GitHub Raw。
- 已保存旧官方地址 `https://github.com/YurizonoMika/TrinityPlugins` 的站点会自动使用新的 jsDelivr 默认源；GitHub 仓库仍作为源码仓库保留。
- 保留 GitHub Raw 与 jsDelivr 的自动回退能力。

## [1.7.1] - 2026-12-13

与插件 SDK / API 版本 **1.7.1** 对齐。

### 修复

- 插件市场在 `raw.githubusercontent.com` 不可达时，自动回退到 jsDelivr CDN（`cdn` / `fastly` / `gcore`）。
- 仓库错误信息会列出尝试过的地址与实际失败原因；成功时在界面显示模块来源。
- 安装仍然强制校验索引、SHA-256、模块 ID 与 SDK 版本。

## [1.7.0] - 2026-12-13

与插件 SDK / API 版本 **1.7.0** 对齐。

### 新增

- 用户设置新增「插件市场」独立设置项：可配置远程仓库地址、获取模块列表、在线安装或更新模块。
- 官方模块仓库：[YurizonoMika/TrinityPlugins](https://github.com/YurizonoMika/TrinityPlugins)，包含插件与小程序共 17 个模块。
- 模块仓库索引校验、SHA-256 校验、重定向 / 内网地址防护与 SDK 版本检查。
- 小程序支持浏览器全屏、`layout: "bleed"` 贴边布局。
- `plugin.fetch` 支持 `timeoutMs` 与同源 frame。
- 新增生产部署脚本：`npm run install:prod`、`npm run start:prod`。

## [1.0.0] - 2026-10-13

首个版本。基于 **Material Design 3 Expressive** 的个人主页 + 博客 + 动态系统，内置插件系统。

### 新增

#### 首页
- 顶栏（站点 Logo、导航、搜索与快捷指令、主题切换、账户菜单）
- 欢迎 Banner（背景图 + 视差滚动、可配置标语与描述）
- 卡片系统：个人资料、个人活动、帖子列表、自定义文本、链接集合、插件数据源 / 小组件
- 卡片支持**拖动排序、编辑、增删、隐藏**，并保存到服务端

#### 博客
- Markdown 发帖，实时/分栏预览，图片上传（按钮 / 粘贴 / 拖拽）
- 封面图、摘要、URL 别名、标签
- **分类**（在设置中维护），列表按分类筛选；标签用于搜索
- 文章可编辑、删除、设为公开 / 隐藏 / 草稿

#### 动态
- 独立的瀑布流页面，每条最多 4 张图、200 字上限，点击放大查看

#### 用户与账户
- 首次访问创建管理员；登录入口固定为 `/teaparty`
- 用户设置：资料、头像裁剪、社交链接、首页标签（文字 + 图标）
- 站点外观：站点图标、横幅（上传 + 裁剪 + 视差）、9 套预设配色 + **Material You 动态取色**（图标 / 横幅 / 自定义图片）
- 账户安全：修改用户名与密码

#### 活动集成
- GitHub、Steam、Nintendo Switch Online（nxapi 官方 znca 代理 + `session_token` 授权、好友在线状态、最近游玩）
- 未配置时优雅降级为手动记录

#### 插件系统
- ZIP 导入，管理端可启用/禁用、设置访客可见性、逐项授权（帖子/动态/设置读取、网络请求、访问令牌、存储读写）
- 插件可提供：帖子内嵌模块（`[[plugin:id/module]]`）、编辑器小工具、Widgets、页面叠加层、独立页面、卡片数据源
- 服务端 `app.js` 在沙箱中运行；前端 `ui.ux` / `ui.js` 运行于独立 shadow root，继承主题与动态取色
- 插件独立存储（`server/data/plugins/<id>/`）与受门禁的资源访问（支持 `?token=`）

#### 数据
- 整站备份导出 / 导入为 ZIP（设置、账户、帖子、动态、卡片、上传文件、已安装插件）

### 工具与合规
- 命令面板（⌘K / Ctrl+K）：搜索文章与动态、执行快捷指令
- AGPL-3.0-or-later 许可，含 `LICENSE` / `NOTICE` / `THIRD-PARTY-LICENSES.md`
- 源文件统一 SPDX 头；`npm run licenses` 重新生成第三方许可清单

[1.7.3]: https://github.com/YurizonoMika/TrinityBlogFramework/releases/tag/v1.7.3
[1.7.2]: https://github.com/YurizonoMika/TrinityBlogFramework/releases/tag/v1.7.2
[1.7.1]: https://github.com/YurizonoMika/TrinityBlogFramework/releases/tag/v1.7.1
[1.7.0]: https://github.com/YurizonoMika/TrinityBlogFramework/releases/tag/v1.7.0
[1.0.0]: https://github.com/YurizonoMika/TrinityBlogFramework/releases/tag/v1.0.0
