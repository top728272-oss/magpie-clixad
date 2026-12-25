# magpie-clixad

一个 magpie provider 插件，把 **Clixad** 模型以 `clixad/<model>` 的形式提供给所有 agent。插件登录用户自己的
Clixad 账号，通过 `GET /v1/models` 读取模型目录，按账号等级筛选高级模型，并把 Chat Completions 请求转发到
Clixad 网关。

> **会消耗积分。** 通过本插件发起的每次模型调用都会消耗你账号里的 Clixad 积分。Clixad 的每日免费额度绑定在
> Clixad 终端里显示的 Gravity 广告上：Magpie 固定发送 `X-Clixad-Ad-Surface: none`，不会显示该广告，也不会使用
> 免费额度。Clixad 目录里标记 `free` 的模型在这里同样按积分计费。用量卡片只会把终端免费池作为旁注显示，并明确写着
> "Magpie 不使用"。

> 状态：v0.1.0。离线假网关 E2E 共 21 项全部通过，产物写入 `artifacts/`。可用 `npm run probe` 和
> `npm run e2e` 运行在线检查；需要登录的在线检查需要 Clixad 令牌。

## 模型与等级门槛

模型目录来自 `GET /v1/models`（公开接口，缓存 60 秒）。插件内置 2026-12-25 的 15 个模型快照，用于未登录状态和目录
请求失败时的兜底。快照与在线目录使用同一套等级门槛；钱包请求失败时只返回普通模型，因此网关休眠或不可达时未解锁账号
也不会看到高级模型。

| 模型 id                   | 档位    | 访问权限                                      | CLI 免费 | 上下文 | 每 100 万 token 输入 / 输出积分 | Magpie 标签 |
| ------------------------- | ------- | --------------------------------------------- | -------- | ------ | ------------------------------- | ----------- |
| `gpt-5-nano`              | cheap   | budget                                        | 否       | 400k   | 7,500 / 60,000                  | 消耗积分    |
| `gpt-6-luna`              | cheap   | budget                                        | 否       | 78k    | 15,000 / 75,000                 | 消耗积分    |
| `claude-haiku-5.5`        | cheap   | budget                                        | 是       | 24k    | 15,000 / 75,000                 | 消耗积分    |
| `glm-5.3-flash`           | cheap   | budget                                        | 否       | 1.05M  | 22,500 / 75,000                 | 消耗积分    |
| `deepseek-v4.1-flash`     | cheap   | budget                                        | 是       | 1.05M  | 22,500 / 90,000                 | 消耗积分    |
| `gemini-3.5-flash-lite`   | cheap   | budget                                        | 是       | 1.05M  | 45,000 / 375,000                | 消耗积分    |
| `kimi-k2.5`               | mid     | budget                                        | 否       | 262k   | 90,000 / 450,000                | 消耗积分    |
| `gemini-3.8-flash`        | mid     | budget 到 2027-01-15                          | 是       | 1.05M  | 112,500 / 562,500               | 消耗积分    |
| `kimi-k2.7-code`          | mid     | premium                                       | 否       | 262k   | 142,500 / 600,000               | 高级积分    |
| `gemini-4-hydrogen`       | mid     | premium                                       | 否       | 1.05M  | 225,000 / 1,125,000             | 高级积分    |
| `claude-sonnet-5.5`       | mid     | premium                                       | 否       | 1M     | 300,000 / 1,500,000             | 高级积分    |
| `gpt-6-sol`               | mid     | premium                                       | 否       | 78k    | 300,000 / 1,500,000             | 高级积分    |
| `kimi-k3`                 | premium | premium                                       | 否       | 1.05M  | 450,000 / 2,250,000             | 高级积分    |
| `claude-opus-5.5`         | premium | premium                                       | 否       | 1M     | 600,000 / 3,000,000             | 高级积分    |
| `claude-fable-5.2`        | premium | premium                                       | 否       | 1M     | 1,200,000 / 6,000,000           | 高级积分    |

- **账号等级门槛：** `provider.models` 会为当前账号调用 `GET /v1/wallet?premium=1`。高级解锁条件是
  `premium.unlocked === true` 或 `premium.credits > 0`。未解锁账号只看到 8 个普通模型，7 个高级模型会被隐藏；
  已解锁账号看到全部 15 个模型。从 `$3` 购买积分包或完成问卷墙调查即可解锁。
- **请求拦截：** 绕过模型列表直接请求高级模型时，加载器会在请求到达网关前返回 HTTP 403 和 OpenAI 形状的
  `premium_locked` 错误。
- **临时促销：** `gemini-3.8-flash` 在 `access_until` 之前按普通模型处理；`2027-01-15T00:00:00Z` 之后按高级
  模型拦截。
- **只消耗积分：** 插件从不给 Magpie 模型设置 `free`，模型描述和标签都会说明消耗 Clixad 积分，并说明 CLI 每日
  免费额度需要终端广告。
- **推理等级：** `variants` 的键来自模型的 `efforts`；合法的 `default_effort` 会作为默认 `reasoningEffort`。
- **费用显示：** `cost` 按最便宜的积分包折算（`280,000 积分 = $3`），只是估算；Clixad 积分并不等于美元。

## 安装

```bash
magpie plugin add ./magpie-clixad
magpie plugin add magpie-clixad
```

在应用里：**Plugins -> Add plugin**，粘贴文件夹路径或包名。

## 登录

`magpie plugin login clixad` 提供三种方式，标签都注明了会消耗 Clixad 积分。

| 方式                                   | 需要                                        | 说明                                                                                                                            |
| -------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **使用 GitHub 登录**                   | GitHub 账号，可选邀请码                     | 调用 `POST /v1/auth/device/start`，打开 `verification_uri`，显示验证码，并轮询 `POST /v1/auth/device/poll`；邀请码只放在轮询里。`403 signup_closed` 会连同等候名单一起显示。 |
| **粘贴 Clixad 令牌**                   | `clixad login` 得到的令牌                   | 用 `GET /v1/wallet` 验证后保存。                                                                                                |
| **使用本机 Clixad CLI 登录**           | `clixad login` 生成的 `~/.clixad/config.json` | 只读读取 CLI 令牌，只有 `tokenGateway` 与当前网关一致时才接受。                                                                |

Clixad 令牌是静态 bearer，没有过期时间也没有 refresh token，并绑定到签发它的网关（`tokenGateway`）。插件把
`gatewayUrl` 保存在账号 metadata 里，之后的请求都使用该地址。换网关需要重新登录。插件没有 `auth.refresh`，并且
从不写入 CLI 配置文件。

## 用量卡片、连续登录与卡片操作

- **用量：** `GET /v1/wallet?premium=1`（缓存 60 秒）生成卡片：
  - `今日免费（仅 Clixad 终端）`：`aside` 信息窗口，显示 CLI 每日免费池，并明确写着需要终端和广告、Magpie 不使用。
  - `积分 · 普通模型`：普通模型可用余额（`notModels` 列出高级模型 id），显示里包含 `budget_after_reset` 的新增额度。
  - `积分 · 高级模型`：高级模型可用余额（`models` 列出高级模型 id）。未解锁时显示 `0 积分` 和解锁方式。
  - 计划显示为 `Clixad 高级已解锁` 或 `Clixad 免费层（仅积分）`。
- **连续登录：** `POST /v1/streak/claim` 接入 Magpie 的 `auth.checkin`。2026-11-14 之后连续登录只提高 CLI 免费
  额度（`free_allowance: true`），不会增加钱包积分；提示会明确说明，并且不返回可消费的 `credit`。
- **卡片操作：** 当 Magpie 提供 `cardActions` 时，卡片显示 **赚取积分（问卷墙）**（`POST /v1/auth/handoff`，
  打开 `https://app.clixad.io/?c=<一次性代码>`）和 **购买积分**（打开控制台）。Magpie 不处理支付。

## 选项

`magpie plugin options clixad '<json>'` 接受：

```json
{ "lang": "auto", "debug": false }
```

- `lang`：`auto`、`en` 或 `zh`。
- `debug`：同时把插件日志输出到 stderr。

高级选项（不在选项编辑器里显示）：`gatewayUrl`（默认 `https://clixad.onrender.com`）、`dashboardUrl`
（默认 `https://app.clixad.io`）、`cliConfigPath`（默认 `~/.clixad/config.json`）。除非使用镜像或测试服务器，否则不要
修改 `gatewayUrl` 和 `dashboardUrl`，因为令牌与网关绑定，`gatewayUrl` 会改变凭据发送的目标。

## 脚本

```bash
npm test          # 离线契约检查 + 假网关 E2E，写入 artifacts/e2e-offline-*
npm run probe     # 在线公开探测：模型、积分包、设备登录；加 --from-cli 读取钱包
npm run e2e       # 在线检查；无令牌时只做公开检查，写入 artifacts/e2e-live-*
```

`npm run probe -- --from-cli --claim` 会额外读取钱包并领取连续登录。
`npm run e2e -- --token <token> --chat` 会发送一次很小的付费请求（消耗 Clixad 积分）。

## 工作原理

1. **请求：** 加载器把 URL 重建为账号的网关地址，发送 `Authorization: Bearer <token>`、
   `X-Clixad-Client: cli/<cli_latest>` 和 `X-Clixad-Ad-Surface: none`，从不发送 `terminal`。
2. **错误：** `premium_locked`、paywall、`paid_*` 限额、维护等错误会转换为 OpenAI 形状的
   `{ error: { message, type, code } }`，保留状态码以及 `premium`、`free_models` 等字段。JSON 401 标记
   `X-Magpie-Sign-In: expired`；HTML/代理 401 标记 `kept`。非 JSON 的边缘 403 会用 gzip 请求体重试一次
   （`application/vnd.clixad.chat+gzip`）。
3. **休眠网关：** 网关是 Render 服务，空闲后会休眠，唤醒可能需要约一分钟。插件使用较长的超时并缓存结果。
4. **隐私：** 凭据只发送到配置的 Clixad 网关，令牌不会以明文写入日志。

## 限制

- Magpie 的每次请求都会消耗 Clixad 积分，广告支持的每日免费额度无法在 Clixad 终端之外使用。
- 高级模型需要账号已解锁高级权限（从 `$3` 购买或完成问卷墙调查）。
- Clixad 的网页搜索没有作为聊天工具暴露；Magpie 自己的搜索是独立的。
- 注册可能被网关限制（`signup_closed`，附带等候名单或邀请码）。
- Clixad 目录没有公布输出 token 上限，因此插件不设置 `limit.output`。

## 非官方互操作声明

本插件通过公开的 Clixad 网关与用户自己的 Clixad 账号互操作，与 Clixad 官方无关联，也未获官方背书。仓库不包含任何
Clixad 源代码。`icon.svg` 和 Magpie 图标里的鸭子标志来自官方 `https://clixad.io/favicon.svg`，仅用于标识服务；
Clixad 名称和标志归其所有者所有。详见 [NOTICE](./NOTICE)。

## 许可证

MIT。详见 [LICENSE](./LICENSE)。
