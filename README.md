# 余额坞 · BalanceDock

一个悬浮在 Windows 桌面上的 API 账户余额小组件。卡片是真透明玻璃，让桌面与壁纸自然透出来；**同一来源的多个 Key 自动合并一行**，只读查询余额，全部凭据本机加密。

![余额坞示意图](docs/images/preview.png)

> 示意图说明：桌面背景由脚本程序化生成；「星海算力」「Northwind AI」两个页面名称、所有金额和备注均为**虚构演示数据**，不是真实账户、真实余额或真实平台。界面来自同一份程序，在隔离配置中接入本地模拟 HTTPS 接口截取。

当前版本 **v1.3.0**，Windows 10/11 x64。安装包目前是**未代码签名**的预发布版本，见 [代码签名状态](#代码签名状态)。

## 不限于某几家平台：自定义余额接口

余额坞的第一入口是 **「自定义余额接口」**：不要求你用的服务在某个固定名单里。只要你的平台或中转站提供一个返回 JSON 的 **HTTPS GET 余额接口**，就可以在向导里接进来：

| 配置项 | 说明 |
| --- | --- |
| 来源名称 | 任意显示名称，例如自己的中转站 / 团队账号 |
| 余额查询地址 | 完整 `https://…` GET 地址；只接受 HTTPS |
| API Key | 任意格式，不强制 `sk-` 前缀；先用真实只读请求验证，成功才保存 |
| 认证 Header 名称 | 默认 `Authorization`，也可用 `x-api-key` 等合法 Header |
| 认证值前缀 | 默认 `Bearer `；可留空或自定义 |
| JSON 余额字段路径（可选） | 留空时自动识别常见字段；嵌套结构可填 `data.balance`、`wallet.credits`、`data.balance_infos[0].total_balance` 等 |
| 币种代码 | `CNY`、`USD`、`JPY` 或任意 3–5 位代码，不同币种分开合计、不做汇率换算 |
| 金额倍率 | 默认 `1`；接口返回分或需要换算时可用 `0.01` 等 |
| 备注 | 可选，显示在来源名称下方 |

添加时会立刻验证：Key 错误、地址不是 HTTPS、JSON 路径不存在都会给出明确提示，并且不会保存失败的自定义来源。验证成功后，接口地址、配置和 Key 一起放进本机 DPAPI 加密保险库。每个自定义来源是一行；同名重复来源会被拒绝。

向导里同时保留几个**可选的官方/常见平台预设**，方便不想自己填接口字段的用户直接粘贴 Key；它们只是快捷方式，你可以完全不用它们。

## 功能

- **透明玻璃小组件**：380px 宽，窗口本身即圆角卡片，没有不透明深色底板。
- **同来源合并**：同一来源的多个 Key 合并成一行并显示 `2 Key` 徽标；相同余额只计一次，不同余额相加。
- **首次启动向导**：选择自定义接口或某个预设 → 填字段 → 真实只读验证 → 加密保存 → 显示余额；不需要编辑文本文件。
- **来源管理**：添加更多 Key、更新凭证、带确认地移除来源；可从旧版 `api.txt` 一键导入并自动去重，原文件不改。
- **全量加密凭据保险库**：所有 API Key 与自定义接口配置用 Windows DPAPI（Electron `safeStorage`）加密后保存到 `vault.json`，磁盘只有密文；界面只显示 Key 末 4 位。
- **自动刷新与兜底**：1 / 5 / 15 / 30 分钟，默认 5 分钟；手动与托盘刷新；失败时保留旧数据并标「旧数据」；中文错误提示。
- **托盘 / 窗口**：点击托盘显示或隐藏、右键菜单、置顶、开机自启（默认关闭）、位置记忆并自动收回屏幕内。
- **本地优先、无遥测**：余额请求只发往你配置的余额地址或你选择的内置预设官方接口，不向余额坞自身服务器上传任何数据。

## 安装

从 [GitHub Releases](https://github.com/masic123/balance-dock/releases) 下载最新版：

- `BalanceDock-Setup-<version>-x64.exe` —— NSIS 安装器（推荐），**按当前用户安装**到 `%LOCALAPPDATA%\Programs\BalanceDock`，不需要管理员；自动创建桌面/开始菜单「余额坞」快捷方式和卸载项。
- `BalanceDock-v<version>-win32-x64.zip` —— 便携版压缩包。
- `SHA256SUMS.txt` / `BUILD_INFO.json` —— 校验和与构建信息。

首次启动会自动打开向导：点「自定义余额接口」填写自己的 HTTPS JSON 余额接口即可，也可以选择某个预设。至少添加一个来源后点「完成，显示余额坞」。

卸载：Windows「设置 → 应用 → 余额坞 → 卸载」。卸载不会删除 `%APPDATA%\BalanceDock` 里的加密配置；要彻底清除请自行删除该目录。

### 代码签名状态

当前发布构建为 **UNSIGNED（未代码签名）**，`Get-AuthenticodeSignature` 状态是 `NotSigned`。Windows SmartScreen 可能显示「未知发布者」。构建脚本支持在构建时通过 `CSC_LINK` / `WIN_CSC_LINK` / `CSC_NAME` 与 `CSC_KEY_PASSWORD` 使用 OV/EV 证书签名；当前 `package.json` 未配置 Azure Trusted Signing 所需的 `win.azureSignOptions`，如需该方式请自行补充 electron-builder 配置。配置证书后运行 `npm run dist` 即可产出签名安装器。请在确认来源可信后再运行未签名构建。

## 自定义接口示例

假设某个服务提供 `GET https://billing.example.com/api/me`，请求头是 `Authorization: Bearer <你的 Key>`，返回：

```json
{ "data": { "balance": "42.50", "currency": "CNY" } }
```

在向导的「自定义余额接口」里填：来源名称任意 → 地址 `https://billing.example.com/api/me` → 你的 Key → 其余保持默认。余额坞会自动找到 `data.balance` 并显示 `¥42.50`。

如果返回的是 `{ "wallet": { "credits": 4250 } }` 且单位是「分」：展开高级选项，填 JSON 字段路径 `wallet.credits`、金额倍率 `0.01`、币种 `CNY`，即得到 `¥42.50`。

> 余额坞只做 GET 余额查询；不会下单、充值、转账或消耗模型 token。自定义接口目前要求 HTTPS，且只发送到你在向导里填写的地址。

## 从源码运行

要求：Windows 10/11 x64、Node.js 22+、`npm`。

```powershell
npm install
npm start          # 开发运行
npm test           # 单元测试（Node 内置 test runner）
node scripts/qa-e2e.mjs            # 主窗口/刷新/托盘等真实 Electron 检查（使用临时 profile）
node scripts/qa-onboarding.mjs     # 向导/保险库/旧版导入/移除来源检查
node scripts/qa-custom-source.mjs  # 自定义 HTTPS JSON 余额接口检查（本地模拟服务器，全部为虚构数据）
npm run pack       # 便携版输出到 release/BalanceDock-win32-x64
npm run dist       # electron-builder NSIS 安装器输出到 dist-installer/
```

主 QA 套件使用临时独立 userData，不碰真实设置。`qa-onboarding.mjs` 会用本机桌面 `api.txt` 里的真实 Key 做只读验证并在结束时清理临时 profile，可用 `BALANCE_DOCK_API_FILE` 指定测试 Key 文件；`qa-custom-source.mjs` 只用本机模拟 HTTPS 服务和虚构 Key，不访问任何真实供应商。未配置证书时 `npm run dist` 会警告并产出未签名安装包。

## 数据与安全

| 文件 | 内容 |
| --- | --- |
| `%APPDATA%\BalanceDock\vault.json` | 只有 DPAPI 加密后的密文（包含 API Key、自定义接口地址/Header/字段配置）；明文只存在于主进程内存 |
| `%APPDATA%\BalanceDock\settings.json` | 窗口位置、置顶、自启、刷新间隔；某些预设需要的账户级 AccessKey 同样以 DPAPI 加密保存 |
| `%APPDATA%\BalanceDock\cache.json` | 脱敏后的余额快照，不含 Key |
| `%USERPROFILE%\Desktop\api.txt` | 仅作为旧版迁移/手动导入来源；导入后不修改、不删除，也不再作为运行数据源 |

- 渲染进程启用 `contextIsolation` 与 `sandbox`，禁用 `nodeIntegration`，严格 CSP；完整 Key 永不进入渲染层。
- 所有 Key 先完成真实只读余额查询验证才会加密保存；重复 Key 会被拦截。
- 自定义接口强制 HTTPS；认证 Header 名称与值前缀有格式校验，错误信息不回显任意响应值或密钥。
- `vault.json` 使用 Windows DPAPI，**不能跨电脑/跨用户复制解密**；在其他电脑请在向导里重新添加，或导入那台电脑自己的 `api.txt`。无法解密的保险库会被锁定并明确报错，程序不会覆盖它。
- electron-builder 只白名单打包 `src/`、`assets/`、`package.json`；发布包不含个人配置、缓存、真实 Key、测试、文档或示意图。

## 项目结构

```
.
├─ assets/                  应用图标
├─ src/main/                主进程：main.js、vault.js、providers.js、groups.js、accounts.js、store.js 等
├─ src/preload.js           主窗口 IPC 桥
├─ src/onboarding-preload.js 向导 IPC 桥
├─ src/renderer/            index.* 透明桌面组件；onboarding.* 首次启动/来源管理
├─ scripts/                 图标、合成示意图、打包、NSIS 构建、端到端 QA
├─ test/                    单元测试（Node 内置 test runner）
├─ docs/images/preview.png  脱敏合成示意图（虚构数据、程序化背景）
├─ ROADMAP.md               路线图
├─ CHANGELOG.md             版本记录
└─ package.json             electron-builder 配置
```

技术栈：Electron 45（Chromium + Node 24）、原生 HTML/CSS/JS、Electron `safeStorage`（DPAPI）、Node 原生 `crypto`（云厂商 RPC 签名）。运行时不依赖第三方库；`electron-builder` 仅用于开发打包。

## 路线图与贡献

见 [ROADMAP.md](ROADMAP.md)。欢迎提交 Issue / Pull Request。请勿在 Issue、日志或截图里粘贴真实 API Key 或真实账户余额；示意图只使用虚构来源与金额。披露安全问题请先私下联系维护者。

## 许可

[MIT](LICENSE)
