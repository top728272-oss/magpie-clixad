# magpie-clixad

一个 magpie provider 插件，把 **Clixad** 模型以 `clixad/<model>` 的形式提供给所有 agent。插件登录用户自己的
Clixad 账号，通过 `GET /v1/models` 读取模型目录，按账号等级筛选高级模型，并把 Chat Completions 请求转发到
Clixad 网关。

> **免费额度加积分。** 免费档模型（`claude-haiku-5.5`、`deepseek-v4.1-flash`、`gemini-3.5-flash-lite`、
> `gemini-3.8-flash`）优先使用 Clixad 每日广告免费额度，用完再扣账号积分。当账号设置允许广告匹配
> （`ad_context` 和 `ad_network` 为 true，且 `free_use.allowed` 不为 false）时，插件会像 Clixad 终端一样加入
> Clixad 广告层：发送 `X-Clixad-Ad-Surface: terminal`，每个用户轮次向 `POST /v1/sponsor/direct?gravity=2`
> 请求一次广告（附带脱敏后的提示词上下文），触发 Gravity 曝光像素，并在响应结束时上报直接曝光和展示。赞助卡片或
> 赞助文案会显示在用量卡片和插件日志里。其他模型的调用仍然消耗 Clixad 积分。把选项 `ads` 设为 `false` 可关闭广告层。

> 状态：v0.2.0。离线假网关 E2E 共 31 项全部通过，产物写入 `artifacts/`。可用 `npm run probe` 和
> `npm run e2e` 运行在线检查；需要登录的在线检查需要 Clixad 令牌。使用已保存账号的在线 E2E 已通过：广告层处于
> 激活状态，`deepseek-v4.1-flash` 返回免费轮次（减免 3 积分，剩余免费额度 299,993）。真实 Magpie 宿主的插件
> 加载、CLI 配置登录、高级模型拦截（到达网关前返回 HTTP 403）、普通模型对话和用量卡片检查已通过。

## 模型与等级门槛

模型目录来自 `GET /v1/models`（公开接口，缓存 60 秒）。插件内置 2026-12-25 的 15 个模型快照，用于未登录状态和目录
请求失败时的兜底。快照与在线目录使用同一套等级门槛；钱包请求失败时只返回普通模型，因此网关休眠或不可达时未解锁账号
也不会看到高级模型。

| 模型 id                   | 档位    | 访问权限                                      | CLI 免费 | 上下文 | 每 100 万 token 输入 / 输出积分 | Magpie 标签（广告开启）     |
| ------------------------- | ------- | --------------------------------------------- | -------- | ------ | ------------------------------- | --------------------------- |
| `gpt-5-nano`              | cheap   | budget                                        | 否       | 400k   | 7,500 / 60,000                  | 消耗积分                    |
| `gpt-6-luna`              | cheap   | budget                                        | 否       | 78k    | 15,000 / 75,000                 | 消耗积分                    |
| `claude-haiku-5.5`        | cheap   | budget                                        | 是       | 24k    | 15,000 / 75,000                 | 今日免费 / 免费已用完       |
| `glm-5.3-flash`           | cheap   | budget                                        | 否       | 1.05M  | 22,500 / 75,000                 | 消耗积分                    |
| `deepseek-v4.1-flash`     | cheap   | budget                                        | 是       | 1.05M  | 22,500 / 90,000                 | 今日免费 / 免费已用完       |
| `gemini-3.5-flash-lite`   | cheap   | budget                                        | 是       | 1.05M  | 45,000 / 375,000                | 今日免费 / 免费已用完       |
| `kimi-k2.5`               | mid     | budget                                        | 否       | 262k   | 90,000 / 450,000                | 消耗积分                    |
| `gemini-3.8-flash`        | mid     | budget 到 2027-01-15                          | 是       | 1.05M  | 112,500 / 562,500               | 今日免费 / 免费已用完       |
| `kimi-k2.7-code`          | mid     | premium                                       | 否       | 262k   | 142,500 / 600,000               | 高级积分                    |
| `gemini-4-hydrogen`       | mid     | premium                                       | 否       | 1.05M  | 225,000 / 1,125,000             | 高级积分                    |
| `claude-sonnet-5.5`       | mid     | premium                                       | 否       | 1M     | 300,000 / 1,500,000             | 高级积分                    |
| `gpt-6-sol`               | mid     | premium                                       | 否       | 78k    | 300,000 / 1,500,000             | 高级积分                    |
| `kimi-k3`                 | premium | premium                                       | 否       | 1.05M  | 450,000 / 2,250,000             | 高级积分                    |
| `claude-opus-5.5`         | premium | premium                                       | 否       | 1M     | 600,000 / 3,000,000             | 高级积分                    |
| `claude-fable-5.2`        | premium | premium                                       | 否       | 1M     | 1,200,000 / 6,000,000           | 高级积分                    |

- **账号等级门槛：** `provider.models` 会为当前账号调用 `GET /v1/wallet?premium=1`。高级解锁条件是
  `premium.unlocked === true` 或 `premium.credits > 0`。未解锁账号只看到 8 个普通模型，7 个高级模型会被隐藏；
  已解锁账号看到全部 15 个模型。从 `$3` 购买积分包或完成问卷墙调查即可解锁。
- **请求拦截：** 绕过模型列表直接请求高级模型时，加载器会在请求到达网关前返回 HTTP 403 和 OpenAI 形状的
  `premium_locked` 错误。
- **临时促销：** `gemini-3.8-flash` 在 `access_until` 之前按普通模型处理；`2027-01-15T00:00:00Z` 之后按高级
  模型拦截。
- **免费池标签：** 广告层激活时，免费模型在钱包显示还有剩余轮次时标记为 `今日免费`，显示为 0 时标记为
  `免费已用完`，描述会说明这是广告支持的每日免费额度。其他模型保持 `消耗积分` 或 `高级积分`。广告层关闭时所有模型
  都显示 `消耗积分` 或 `高级积分`，免费模型的描述会说明每日免费额度需要广告层。插件不会给 Magpie 模型设置 `free`，
  免费额度由用量卡片展示。
- **推理等级：** `variants` 的键来自模型的 `efforts`；合法的 `default_effort` 会作为默认 `reasoningEffort`。
- **费用显示：** `cost` 按最便宜的积分包折算（`280,000 积分 = $3`），只是估算；Clixad 积分并不等于美元。

## 安装

```bash
magpie plugin add ./magpie-clixad
magpie plugin add magpie-clixad
```

在应用里：**Plugins -> Add plugin**，粘贴文件夹路径或包名。

## 登录

`magpie plugin login clixad` 提供三种方式，标签都提到广告免费额度与积分。

| 方式                                   | 需要                                        | 说明                                                                                                                            |
| -------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **使用 GitHub 登录**                   | GitHub 账号，可选邀请码                     | 调用 `POST /v1/auth/device/start`，打开 `verification_uri`，显示验证码，并轮询 `POST /v1/auth/device/poll`；邀请码只放在轮询里。`403 signup_closed` 会连同等候名单一起显示。 |
| **粘贴 Clixad 令牌**                   | `clixad login` 得到的令牌                   | 用 `GET /v1/wallet` 验证后保存。                                                                                                |
| **使用本机 Clixad CLI 登录**           | `clixad login` 生成的 `~/.clixad/config.json` | 只读读取 CLI 令牌，只有 `tokenGateway` 与当前网关一致时才接受。                                                                |

Clixad 令牌是静态 bearer，没有过期时间也没有 refresh token，并绑定到签发它的网关（`tokenGateway`）。插件把
`gatewayUrl` 保存在账号 metadata 里，之后的请求都使用该地址。换网关需要重新登录。插件没有 `auth.refresh`，并且
从不写入 CLI 配置文件。

## 用量卡片、连续登录与卡片操作

- **用量：** `GET /v1/wallet?premium=1` 使用广告层选择的 surface（缓存 60 秒）生成卡片：
  - `今日免费（广告支持）`：激活的免费窗口（`free: true`），显示剩余每日额度、免费模型 id，显示文本为
    `免费模型优先使用`。广告层激活时显示。
  - `今日免费（仅 Clixad 终端）`：广告层关闭时的 `aside` 信息窗口，说明需要广告同意和广告层，或说明广告层已在插件
    选项里关闭，并明确 Magpie 不使用。
  - `赞助`：广告层激活时显示的 `aside` 窗口，展示最近一次赞助卡片（品牌、标题、行动按钮和展示次数），没有广告时
    显示广告位就绪。
  - `积分 · 普通模型`：普通模型可用余额（`notModels` 列出高级模型 id），显示里包含 `budget_after_reset` 的新增额度。
  - `积分 · 高级模型`：高级模型可用余额（`models` 列出高级模型 id）。未解锁时显示 `0 积分` 和解锁方式。
  - 计划显示为 `Clixad 高级已解锁`、`Clixad 免费层（广告支持）` 或 `Clixad 免费层（仅积分）`。
- **连续登录：** `POST /v1/streak/claim` 接入 Magpie 的 `auth.checkin`。2026-11-14 之后连续登录只提高 CLI 免费
  额度（`free_allowance: true`），不会增加钱包积分；提示会明确说明，并且不返回可消费的 `credit`。
- **卡片操作：** 当 Magpie 提供 `cardActions` 时，卡片显示 **赚取积分（问卷墙）**（`POST /v1/auth/handoff`，
  打开 `https://app.clixad.io/?c=<一次性代码>`）和 **购买积分**（打开控制台）。Magpie 不处理支付。

## 选项

`magpie plugin options clixad '<json>'` 接受：

```json
{ "lang": "auto", "ads": true, "debug": false }
```

- `lang`：`auto`、`en` 或 `zh`。
- `ads`：运行 Clixad 广告层（默认 `true`）。设为 `false` 时固定发送 `X-Clixad-Ad-Surface: none`，不请求赞助内容，
  也不使用免费轮次。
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
`npm run e2e -- --token <token> --chat` 会发送一次很小的对话请求：广告层激活时优先使用免费额度，否则消耗 Clixad
积分。

## 工作原理

1. **请求：** 加载器把 URL 重建为账号的网关地址，发送 `Authorization: Bearer <token>` 和
   `X-Clixad-Client: cli/<cli_latest>`；广告层激活时 `X-Clixad-Ad-Surface` 为 `terminal`，否则为 `none`。
2. **广告层：** 请求前先读取 `GET /v1/account/settings`（缓存 5 分钟），检查 `ad_context`、`ad_network` 和
   `free_use.allowed`。每个对话轮次最多每 30 秒请求一次 `POST /v1/sponsor/direct?gravity=2`，并按会话与上下文去重
   60 秒。用户轮次会先脱敏（邮箱、密钥、令牌、URL、路径、IP、卡号和电话号码，最多 20,000 字符，至少 4 个字母）；
   会话 id 来自 Magpie 会话（由 `chat.headers` 钩子写入，转发前删除），没有会话时使用系统消息和首条用户消息的哈希。
   响应带 Gravity 卡片时，插件用 `user-agent: clixad-cli` 请求 `GET <gateway><impression_path>`；响应流结束时上报
   `POST /v1/sponsor/direct/impression`（每个 `serve_token` 和可见时间）以及
   `POST /v1/sponsor/direct/views`（`measure` 和格式列表）。sponsor direct 返回 404 时，该账号后续请求关闭广告 surface。
3. **错误：** `premium_locked`、paywall、`paid_*` 限额、维护等错误会转换为 OpenAI 形状的
   `{ error: { message, type, code } }`，保留状态码以及 `premium`、`free_models` 等字段。JSON 401 标记
   `X-Magpie-Sign-In: expired`；HTML/代理 401 标记 `kept`。非 JSON 的边缘 403 会用 gzip 请求体重试一次
   （`application/vnd.clixad.chat+gzip`）。
4. **休眠网关：** 网关是 Render 服务，空闲后会休眠，唤醒可能需要约一分钟。插件使用较长的超时并缓存结果。
5. **隐私：** 凭据和广告上下文只发送到配置的 Clixad 网关。广告上下文离开本机前会先脱敏，令牌不会以明文写入日志。

## 限制

- 免费轮次取决于网关是否提供免费池以及账号的广告同意。广告同意关闭或广告层被禁用时，免费模型会按 Clixad 积分计费。
- Magpie 没有广告组件，所以赞助卡片显示在用量卡片的旁注和插件日志里，而不是渲染成横幅。
- 高级模型需要账号已解锁高级权限（从 `$3` 购买或完成问卷墙调查）。
- Clixad 的网页搜索没有作为聊天工具暴露；Magpie 自己的搜索是独立的。
- 注册可能被网关限制（`signup_closed`，附带等候名单或邀请码）。
- Clixad 目录没有公布输出 token 上限，因此插件不设置 `limit.output`。

## 非官方互操作声明

本插件通过公开的 Clixad 网关与用户自己的 Clixad 账号互操作，与 Clixad 官方无关联，也未获官方背书。`src/ads.mjs`
里的广告上下文脱敏规则改编自 Clixad CLI，按 Apache License 2.0 授权（见 [NOTICE](./NOTICE) 和
[LICENSE-APACHE](./LICENSE-APACHE)）；仓库不包含其他 Clixad 源代码。`icon.svg` 和 Magpie 图标里的鸭子标志来自
官方 `https://clixad.io/favicon.svg`，仅用于标识服务；Clixad 名称和标志归其所有者所有。详见 [NOTICE](./NOTICE)。

## 许可证

MIT。详见 [LICENSE](./LICENSE)。
