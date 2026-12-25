const MESSAGES = {
  zh: {
    providerName: "Clixad",

    loginOauth: "使用 GitHub 登录（消耗 Clixad 积分）",
    loginPaste: "粘贴 Clixad 令牌（消耗 Clixad 积分）",
    loginCli: "使用本机 Clixad CLI 登录（消耗 Clixad 积分）",

    promptInvite: "邀请码（可选）",
    placeholderInvite: "没有就留空",
    promptToken: "Clixad 令牌（来自 clixad login / ~/.clixad/config.json）",

    oauthInstructions:
      "在刚打开的页面输入验证码 {code}。Magpie 会消耗你的 Clixad 积分；每日免费额度需要 Clixad 终端里的广告，Magpie 不会使用它。",
    errDeviceExpired: "Clixad 设备验证码已过期，请重新登录。",
    errDeviceUnavailable: "Clixad 网关没有响应登录轮询，请重试。",
    errCancelled: "登录已取消。",
    errDeviceNotConfigured:
      "这个 Clixad 网关没有配置 GitHub 登录（HTTP 501）。请改用粘贴令牌或本机 Clixad CLI 登录。",
    errSignupClosed: "{message}{waitlist}",
    errWaitlist: "（等候名单：{url}）",
    errUnknownSession: "Clixad 登录会话不存在或已过期，请重新登录。",
    errLoginUnavailable:
      "这个 Clixad 网关暂时无法使用 GitHub 登录。请改用粘贴令牌或本机 Clixad CLI 登录。",

    errKeyMissing: "缺少 Clixad 令牌。",
    errTokenInvalid: "Clixad 拒绝了这个令牌（HTTP {status}）。请确认它属于 {gateway}。",
    errGatewayMismatch:
      "这个 CLI 登录属于另一个 Clixad 网关（{actual}），本插件使用 {expected}。请对 {expected} 运行 clixad login，或粘贴对应令牌。",
    errCliConfigMissing: "没有找到 Clixad CLI 登录（{path}）。请先运行 clixad login。",
    errCliConfigBad: "无法解析 Clixad CLI 配置：{path}（{reason}）",
    errCliNoToken: "Clixad CLI 配置里没有令牌：{path}。请先运行 clixad login。",
    errCliNoGateway:
      "Clixad CLI 配置里没有 tokenGateway，请重新运行 clixad login，让登录绑定到网关。",

    errSignInExpired: "Clixad 拒绝了这次登录，请重新登录。",
    errGatewayUnavailable:
      "Clixad 网关没有响应。它会休眠，唤醒最多需要一分钟，请稍后重试。",
    errWalletUnavailable:
      "Clixad 网关没有响应钱包请求，无法检查高级权限，因此高级模型保持隐藏。",
    errForbidden: "Clixad 拒绝了这次请求（HTTP 403）。",
    errRateLimited: "Clixad 限流了这次请求（HTTP 429）。",
    errMaintenance: "Clixad 正在维护。",
    errUpstream: "Clixad 返回 HTTP {status}。",
    errTimeout: "请求超时，请重试。",
    errUnknownAction: "未知的 Clixad 操作：{id}",
    errEdgeBlocked: "Clixad 网关或其边缘代理返回了 HTTP {status}，响应不是 JSON 错误。",

    premiumLocked:
      "这个 Clixad 账号的高级模型已锁定。完成一次问卷墙调查，或从 {usd} 起购买积分即可解锁。",
    premiumLockedDefault:
      "这个 Clixad 高级模型已锁定。完成一次问卷墙调查，或从 {usd} 起购买积分即可解锁。",
    paywallNotEnough:
      "Clixad 积分不足以完成这次请求（余额 {balance}，预计 {estimate} 积分）。Magpie 的每次调用都会消耗 Clixad 积分；请到 https://app.clixad.io 赚取积分，或选择更便宜的模型。",
    paywallFreeHint:
      " 每日免费额度只在显示广告的 Clixad 终端里有效（{models}），Magpie 不会使用它。",

    usagePlanPremium: "Clixad 高级已解锁",
    usagePlanFree: "Clixad 免费层（仅积分）",
    usageFreeName: "今日免费（仅 Clixad 终端）",
    usageFreeNeedsAd: "剩 {left} · 需要 Clixad 终端和广告同意 · Magpie 不使用",
    usageFreeDisplay: "剩 {left} / {total} · 仅 Clixad 终端 · Magpie 不使用",
    usageBudgetName: "积分 · 普通模型",
    usageBudgetDisplay: "{balance} 积分可用于普通模型",
    usageBudgetReset: " · 另有 {more} 在 00:00 UTC 可用",
    usagePremiumName: "积分 · 高级模型",
    usagePremiumDisplay: "{balance} 积分可用于高级模型",
    usagePremiumLocked:
      "0 积分 · 高级已锁定（从 {usd} 起购买或完成问卷墙调查）",

    actionEarnLabel: "赚取积分（问卷墙）",
    actionEarnConfirm:
      "用一次性代码登录并打开 app.clixad.io。奖励在任务确认后到账。Magpie 的请求会消耗 Clixad 积分；每日免费额度需要 Clixad 终端广告。",
    actionTopupLabel: "购买积分",

    checkinClaimedFree:
      "第 {day}/{length} 天：今日和明日的每日免费额度 +{credits}（仅 Clixad 终端；不会增加可用积分）",
    checkinClaimedCredits: "第 {day}/{length} 天：+{credits} 积分",
    checkinDone: "今天的 Clixad 连续登录已经计入",
    checkinUnavailable: "这个 Clixad 网关不提供连续登录领取",
    checkinFailed: "Clixad 连续登录领取失败：{reason}",

    modelDescPremium:
      "高级模型：未解锁高级权限或没有高级积分时不可用。",
    modelDescCredits: "通过 Magpie 的每次请求都会消耗 Clixad 积分。",
    modelDescFree: "Clixad 每日免费额度需要终端广告，这里不会使用。",
    modelDescPrice: "每 100 万 token 输入 {input} / 输出 {output} 积分。",
    modelTagCredits: "消耗积分",
    modelTagPremium: "高级积分",
  },
  en: {
    providerName: "Clixad",

    loginOauth: "Sign in with GitHub (uses Clixad credits)",
    loginPaste: "Paste a Clixad token (uses Clixad credits)",
    loginCli: "Use this computer's Clixad CLI sign-in (uses Clixad credits)",

    promptInvite: "Invite code (optional)",
    placeholderInvite: "leave empty if none",
    promptToken: "Clixad token (from clixad login / ~/.clixad/config.json)",

    oauthInstructions:
      "Enter the code {code} on the page that just opened. Magpie spends your Clixad credits; daily free turns need the Clixad terminal ad and are not used by Magpie.",
    errDeviceExpired: "The Clixad device code expired. Run login again.",
    errDeviceUnavailable: "The Clixad gateway did not answer the sign-in poll. Try again.",
    errCancelled: "The sign-in was cancelled.",
    errDeviceNotConfigured:
      "This Clixad gateway has no GitHub sign-in configured (HTTP 501). Paste a token or use the Clixad CLI sign-in instead.",
    errSignupClosed: "{message}{waitlist}",
    errWaitlist: " (waitlist: {url})",
    errUnknownSession: "The Clixad sign-in session is unknown or expired. Run login again.",
    errLoginUnavailable:
      "GitHub sign-in is unavailable on this Clixad gateway. Paste a token or use the Clixad CLI sign-in instead.",

    errKeyMissing: "The Clixad token is missing.",
    errTokenInvalid: "Clixad refused the token (HTTP {status}). Check that it belongs to {gateway}.",
    errGatewayMismatch:
      "The CLI sign-in is for a different Clixad gateway ({actual}); this plugin uses {expected}. Run clixad login against {expected} or paste its token.",
    errCliConfigMissing: "No Clixad CLI sign-in found at {path}. Run clixad login first.",
    errCliConfigBad: "Cannot parse the Clixad CLI config: {path} ({reason})",
    errCliNoToken: "The Clixad CLI config has no token: {path}. Run clixad login first.",
    errCliNoGateway:
      "The Clixad CLI config has no tokenGateway; run clixad login again so the sign-in is bound to a gateway.",

    errSignInExpired: "Clixad refused the sign-in. Sign in again.",
    errGatewayUnavailable:
      "The Clixad gateway did not answer. It sleeps when idle and can take a minute to wake; try again shortly.",
    errWalletUnavailable:
      "The Clixad gateway did not answer the wallet request; premium access could not be checked, so premium models stay hidden.",
    errForbidden: "Clixad refused the request (HTTP 403).",
    errRateLimited: "Clixad rate-limited the request (HTTP 429).",
    errMaintenance: "Clixad is under maintenance.",
    errUpstream: "Clixad answered HTTP {status}.",
    errTimeout: "The request timed out. Try again.",
    errUnknownAction: "Unknown Clixad action: {id}",
    errEdgeBlocked: "Clixad gateway or its edge proxy answered HTTP {status} without a JSON error.",

    premiumLocked:
      "Clixad premium models are locked for this account. Complete an offer-wall survey or buy credits from {usd} to unlock them.",
    premiumLockedDefault:
      "This Clixad premium model is locked. Complete an offer-wall survey or buy credits from {usd} to unlock it.",
    paywallNotEnough:
      "Clixad credits are not enough for this request (balance {balance}, estimated {estimate} credits). Clixad credits are used for every Magpie call; earn credits at https://app.clixad.io or choose a cheaper model.",
    paywallFreeHint:
      " Free daily turns exist only in the Clixad terminal with the ad shown ({models}); they are not used by Magpie.",

    usagePlanPremium: "Clixad premium unlocked",
    usagePlanFree: "Clixad free tier (credits only)",
    usageFreeName: "Free today (Clixad terminal only)",
    usageFreeNeedsAd: "{left} left · needs Clixad terminal + ad consent · not used by Magpie",
    usageFreeDisplay: "{left} of {total} left · Clixad terminal only · not used by Magpie",
    usageBudgetName: "Credits · budget models",
    usageBudgetDisplay: "{balance} credits usable on budget models",
    usageBudgetReset: " · +{more} usable at 00:00 UTC",
    usagePremiumName: "Credits · premium models",
    usagePremiumDisplay: "{balance} credits usable on premium models",
    usagePremiumLocked:
      "0 credits · premium locked (buy from {usd} or complete an offer-wall survey)",

    actionEarnLabel: "Earn credits (offer wall)",
    actionEarnConfirm:
      "Opens app.clixad.io signed in with a one-time code. Rewards arrive after offers confirm. Magpie requests spend Clixad credits; the daily free pool needs the Clixad terminal ad.",
    actionTopupLabel: "Buy credits",

    checkinClaimedFree:
      "Day {day}/{length}: daily free limit +{credits} for today and tomorrow (Clixad terminal only; no spendable credits added)",
    checkinClaimedCredits: "Day {day}/{length}: +{credits} credits",
    checkinDone: "Today's Clixad streak is already counted",
    checkinUnavailable: "Clixad streak claim is not offered on this gateway",
    checkinFailed: "Clixad streak claim failed: {reason}",

    modelDescPremium:
      "Premium model: locked unless premium is unlocked or premium credits are available.",
    modelDescCredits: "Uses Clixad credits for every request through Magpie.",
    modelDescFree: "The Clixad daily free pool needs the terminal ad and is not used here.",
    modelDescPrice: "{input} in / {output} out credits per 1M tokens.",
    modelTagCredits: "uses credits",
    modelTagPremium: "premium credits",
  },
};

function systemLocale() {
  if (typeof process !== "undefined") {
    for (const name of ["MAGPIE_LANG", "LC_ALL", "LC_MESSAGES", "LANG"]) {
      const value = String(process.env?.[name] ?? "").trim();
      if (value && !/^(c|posix)(\.|$)/i.test(value)) return value;
    }
  }
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale ?? "";
  } catch {
    return "";
  }
}

export function detectLang({ locale = systemLocale() } = {}) {
  const value = String(locale ?? "").trim().toLowerCase();
  return value.startsWith("zh") ? "zh" : "en";
}

export function resolveLang(options = {}) {
  const raw = String(options.lang ?? "auto").trim().toLowerCase();
  if (raw.startsWith("zh")) return "zh";
  if (raw.startsWith("en")) return "en";
  return detectLang();
}

export function t(lang, key, vars = {}) {
  const dict = MESSAGES[lang] ?? MESSAGES.en;
  const raw = dict[key] ?? MESSAGES.en[key] ?? key;
  return String(raw).replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? `{${name}}`);
}

export const MESSAGES_ALL = MESSAGES;
