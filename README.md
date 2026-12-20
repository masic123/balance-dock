# 余额坞 · BalanceDock

一个悬浮在 Windows 桌面上的 API 账户余额小组件。配色取自桌面壁纸的薄雾湖蓝、晨曦暖金与冰蓝，卡片是**真正透出桌面与壁纸的透明玻璃**。**同一来源的多个 Key 自动合并为一行**，只读查余额，全部凭据本机加密。

![首次启动向导](docs/images/onboarding.png)

> 当前版本 **v1.2.0**，Windows 10/11 x64。公开安装包尚为**未代码签名**的预发布版本（见下方 [代码签名状态](#代码签名状态)）。

## 功能

- **透明玻璃小组件**：380px 宽，窗口本身即圆角卡片；壁纸 / 后面的窗口内容真实透出，没有不透明深色底板。
- **同来源合并**：同一平台的多个 Key 合并为一行（例如 DeepSeek 两个 Key、阿里云千问 / 百炼 → 一行「阿里云」），行上小徽标 `2 Key` 提示已合并。同来源相同余额只计一次，不同余额相加。
- **首次启动向导**：选择来源 → 粘贴自己的 Key → 真实只读查询验证 → 加密保存 → 显示余额。不需要编辑文本文件。
- **来源管理**：随时添加更多 Key、更新阿里云 AccessKey、带确认地移除来源；支持从旧版 `api.txt` 一键导入并自动去重（原文件不改）。
- **全量加密凭据保险库**：所有 API Key 用 Windows DPAPI（Electron `safeStorage`）加密保存到 `vault.json`，磁盘上只有密文；界面只显示末 4 位。阿里云 AccessKey 同样用 DPAPI 加密。
- **自动刷新与兜底**：1 / 5 / 15 / 30 分钟，默认 5 分钟；手动和托盘刷新；失败时保留旧数据并标注「旧数据」；中文错误提示。
- **托盘 / 窗口**：点击托盘显示或隐藏、右键菜单、置顶开关、开机自启（默认关闭）、位置记忆并自动收回屏幕内。
- **只读、本地优先、无遥测**：只调用各平台余额查询接口；不上传任何数据到自有服务器。

## 内置余额来源

| 来源 | 凭证 | 余额接口 |
| --- | --- | --- |
| DeepSeek | 一个或多个 `sk-…` API Key | `GET https://api.deepseek.com/user/balance` |
| Kimi | `sk-…` API Key | `GET https://api.moonshot.cn/v1/users/me/balance` |
| MiniMax | `sk-api-…` API Key | `GET https://api.minimax.cn/account/query_balance` |
| 阿里云（通义千问 / 百炼） | AccessKey ID + Secret | BSS `QueryAccountBalance`（2017-12-14，HMAC-SHA1；需 `bss:DescribeAcccount`） |
| 蝶祈云中转站 | 任一活跃 `sk-…` Key | `GET https://cfapi.dieqiyun.top/v1/usage`（账户钱包余额，按人民币显示并计入合计） |
| 天大智算（可选/旧版） | 旧版 `tk-…` Key | 无公开余额 API，静态显示「校内免费」，不计入金额 |

说明：阿里云 `sk-` / `sk-ws-` 推理 Key **不能**查询账户余额，必须使用 AccessKey。蝶祈云接口的 `unit` 字段虽标 `USD`，实际钱包按人民币结算，因此界面显示 `¥` 并计入人民币合计。

## 安装

从 [GitHub Releases](https://github.com/masic123/balance-dock/releases) 下载：

- `BalanceDock-Setup-1.2.0-x64.exe` —— NSIS 安装器（推荐），**按当前用户安装**到 `%LOCALAPPDATA%\Programs\BalanceDock`，无需管理员权限，自动创建桌面/开始菜单「余额坞」快捷方式和卸载项。
- `BalanceDock-v1.2.0-win32-x64.zip` —— 便携版压缩包。
- `SHA256SUMS.txt` / `BUILD_INFO.json` —— 校验和与构建信息。

首次启动会自动打开[首次启动向导](#功能)：添加至少一个来源后点「完成，显示余额坞」。

卸载：Windows「设置 → 应用 → 余额坞 → 卸载」。卸载不会删除 `%APPDATA%\BalanceDock` 中的加密配置；要彻底清除请手动删除该目录。

### 代码签名状态

当前发布构建 **未代码签名**（`Get-AuthenticodeSignature` 为 `NotSigned`）。Windows SmartScreen 可能显示「未知发布者」。代码已支持在构建时通过 `CSC_LINK` / `CSC_KEY_PASSWORD` 使用 OV/EV 证书或 Azure Trusted Signing 签名；配置证书后运行 `npm run dist` 即可产出签名安装器。

## 从源码运行

要求：Windows 10/11 x64、Node.js 22+。

```powershell
npm install
npm start          # 开发运行
npm test           # 单元测试（Node 内置 test runner）
node scripts/qa-e2e.mjs         # 主窗口/迁移/刷新/托盘等真实 Electron 检查
node scripts/qa-onboarding.mjs  # 向导/保险库/旧版导入/移除来源检查
npm run pack       # 便携版输出到 release/BalanceDock-win32-x64
npm run dist       # electron-builder NSIS 安装器输出到 dist-installer/
```

`qa-e2e.mjs` / `qa-onboarding.mjs` 使用临时独立 userData，不碰真实设置；向导 QA 会使用本机桌面 `api.txt` 里的真实 Key 做只读验证并在结束时清理临时 profile。可用 `BALANCE_DOCK_API_FILE` 指定测试用 Key 文件。未配置证书时 `npm run dist` 会警告并产出未签名安装包。

## 数据与安全

| 文件 | 内容 |
| --- | --- |
| `%APPDATA%\BalanceDock\vault.json` | 只有 DPAPI 加密后的密文；明文 Key 只存在于主进程内存 |
| `%APPDATA%\BalanceDock\settings.json` | 窗口位置、置顶、自启、刷新间隔；阿里云 AccessKey 为 DPAPI 加密的 `aliyunEnc` |
| `%APPDATA%\BalanceDock\cache.json` | 脱敏后的余额快照，不含 Key |
| 旧版 `%USERPROFILE%\Desktop\api.txt` | 仅作为旧版迁移/手动导入来源；导入后不修改、不删除，也不再作为运行数据源 |

- 渲染进程启用 `contextIsolation`、`sandbox`，禁用 `nodeIntegration`，严格 CSP；完整 Key 永不进入渲染层。
- 所有 Key 先完成真实只读余额查询验证才会加密保存；重复 Key 会被拦截。
- 网络请求仅发往：`api.deepseek.com`、`api.moonshot.cn`、`api.minimax.cn`、`business.aliyuncs.com`、`cfapi.dieqiyun.top`。切换平台地址需要修改适配器源码。
- `vault.json` 使用 Windows DPAPI，**不能跨电脑/跨用户复制解密**；在其他电脑请在向导里重新添加或导入该电脑自己的 `api.txt`。无法解密的保险库会被锁定并明确报错，程序不会覆盖它。
- electron-builder 只白名单打包 `src/`、`assets/`、`package.json`；发布包不含个人配置、缓存、真实 Key、测试或文档。

## 项目结构

```
.
├─ assets/                  应用图标
├─ src/
│  ├─ main/                 主进程：main.js、vault.js、providers.js、aliyun.js、groups.js、accounts.js、store.js
│  ├─ preload.js            主窗口 IPC 桥
│  ├─ onboarding-preload.js 向导 IPC 桥
│  └─ renderer/             index.* 透明桌面组件；onboarding.* 首次启动/来源管理
├─ scripts/                 图标、预览、打包、NSIS 构建、端到端 QA
├─ test/                    单元测试（Node 内置 test runner）
├─ docs/                    产品化计划（ROADMAP）与截图
├─ package.json             electron-builder 配置
└─ README.md
```

技术栈：Electron 45（Chromium + Node 24）、原生 HTML/CSS/JS、Electron `safeStorage`（DPAPI）、Node 原生 `crypto`（阿里云 RPC 签名）。运行时不依赖第三方库；`electron-builder` 仅用于开发打包。

测试现状：单元测试 **47** 项、打包版主界面检查 **42** 项、打包版向导/保险库检查 **25** 项全部通过。

## 路线图与贡献

见 [docs/PRODUCTIZATION_PLAN.md](docs/PRODUCTIZATION_PLAN.md)：v1.2.0 已完成 M1 产品化（安装器、向导、全量加密保险库、干净发布）。后续 M2/M3：代码签名、自动更新、适配器契约测试、显式账号/来源模型、`net.fetch` 系统代理兼容、自定义中转站模板、英文界面与低余额提醒等。

欢迎提交 Issue / Pull Request。请勿在 Issue、日志或截图中粘贴真实 API Key；披露安全问题请先私下联系维护者。

## 许可

[MIT](LICENSE)
