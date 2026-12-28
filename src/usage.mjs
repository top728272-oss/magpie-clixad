import { DAY_SPAN_SECONDS, DEFAULT_PREMIUM_UNLOCK_USD } from "./constants.mjs";
import { premiumModelIds, premiumUnlocked } from "./catalog.mjs";
import { t } from "./i18n.mjs";
import {
  formatCredits,
  formatUsd,
  nextUtcMidnightIso,
  toNumber,
} from "./util.mjs";

export function normalizeWallet(payload) {
  const raw = payload && typeof payload === "object" ? payload : {};
  const rawFree =
    raw.free_tier && typeof raw.free_tier === "object" ? raw.free_tier : null;
  const free = rawFree
    ? {
        dailyCredits: toNumber(rawFree.daily_credits, 0),
        creditsLeft: toNumber(rawFree.credits_left, 0),
        models: Array.isArray(rawFree.models)
          ? rawFree.models.map((item) => String(item))
          : [],
        turnsLeft:
          rawFree.turns_left && typeof rawFree.turns_left === "object"
            ? { ...rawFree.turns_left }
            : {},
        recommended: String(rawFree.recommended ?? "").trim(),
        withAd: Boolean(rawFree.with_ad),
        adNeeded: Boolean(rawFree.ad_needed),
        consentNeeded: Boolean(rawFree.consent_needed),
      }
    : null;
  const rawSpendable =
    raw.spendable && typeof raw.spendable === "object" ? raw.spendable : null;
  const spendableOk =
    rawSpendable &&
    [
      rawSpendable.budget,
      rawSpendable.premium,
      rawSpendable.budget_after_reset,
    ].every(
      (value) =>
        typeof value === "number" && Number.isFinite(value) && value >= 0,
    );
  const spendable = spendableOk
    ? {
        budget: rawSpendable.budget,
        premium: rawSpendable.premium,
        budgetAfterReset: rawSpendable.budget_after_reset,
      }
    : null;
  const rawPremium =
    raw.premium && typeof raw.premium === "object" ? raw.premium : null;
  let premium = rawPremium
    ? {
        unlocked: rawPremium.unlocked === true,
        credits: toNumber(rawPremium.credits, 0),
      }
    : null;
  if (!premium && spendable && spendable.premium > 0) {
    premium = { unlocked: false, credits: spendable.premium };
  }
  return {
    balance: toNumber(raw.balance, 0),
    free,
    premium,
    spendable,
    grantPerAd: toNumber(raw.grant_per_ad, 0),
    adsToday: toNumber(raw.ads_today, 0),
    earnedUsdToday: toNumber(raw.earned_usd_today, 0),
    maxRewardUsdPerDay: toNumber(raw.max_reward_usd_per_day, 0),
    screenoutsToday: toNumber(raw.screenouts_today, 0),
    screenoutCreditsToday: toNumber(raw.screenout_credits_today, 0),
    ledger: Array.isArray(raw.ledger) ? raw.ledger.slice() : [],
  };
}

export function buildUsage({
  wallet,
  catalog = null,
  user = "",
  lang = "en",
  now = Date.now(),
  cardActions = false,
  adsActive = false,
  adsEnabled = true,
  adState = null,
} = {}) {
  const normalized =
    wallet?.free !== undefined || wallet?.spendable !== undefined
      ? wallet
      : normalizeWallet(wallet);
  const usage = { windows: [] };
  const unlocked = premiumUnlocked(normalized.premium);
  usage.plan = t(
    lang,
    unlocked
      ? "usagePlanPremium"
      : adsActive
        ? "usagePlanFreeAds"
        : "usagePlanFree",
  );
  if (user) usage.user = String(user);
  const premiumIds = premiumModelIds(catalog, now);
  const unlockUsd = formatUsd(
    catalog?.premiumUnlockUsd ?? DEFAULT_PREMIUM_UNLOCK_USD,
  );
  const free = normalized.free;
  if (free) {
    const left = formatCredits(free.creditsLeft);
    const total = formatCredits(free.dailyCredits);
    const needsAd = free.adNeeded || free.consentNeeded;
    const freeWindow = adsActive
      ? {
          name: t(lang, "usageFreeNameActive"),
          unit: "credits",
          amount: free.creditsLeft,
          limit: free.dailyCredits,
          display: t(lang, "usageFreeDisplayActive", { left, total }),
          resetsAt: nextUtcMidnightIso(now),
          span: DAY_SPAN_SECONDS,
          free: true,
          models: free.models,
        }
      : {
          name: t(lang, "usageFreeName"),
          unit: "credits",
          amount: free.creditsLeft,
          limit: free.dailyCredits,
          display: needsAd
            ? t(lang, adsEnabled ? "usageFreeNeedsAd" : "usageFreeDisabled", {
                left,
              })
            : t(lang, "usageFreeDisplay", { left, total }),
          resetsAt: nextUtcMidnightIso(now),
          span: DAY_SPAN_SECONDS,
          aside: true,
        };
    if (free.dailyCredits > 0) {
      const used =
        ((free.dailyCredits - free.creditsLeft) / free.dailyCredits) * 100;
      freeWindow.used =
        Math.round(Math.max(0, Math.min(100, used)) * 100) / 100;
    }
    usage.windows.push(freeWindow);
  }
  if (adsActive) {
    const shown =
      toNumber(adState?.impressions, 0) + toNumber(adState?.linesServed, 0);
    const lastAd =
      adState?.lastAd && typeof adState.lastAd === "object"
        ? adState.lastAd
        : null;
    let display = t(lang, "usageSponsoredIdle");
    if (lastAd) {
      const brand = String(lastAd.brand ?? "").trim();
      const headline = String(lastAd.headline ?? lastAd.body ?? "").trim();
      const cta = String(lastAd.cta ?? "").trim();
      display = t(lang, "usageSponsoredDisplay", {
        brand: brand || t(lang, "usageSponsoredName"),
        headline,
        cta,
        count: formatCredits(shown),
      });
    } else if (shown > 0) {
      display = t(lang, "usageSponsoredCount", { count: formatCredits(shown) });
    }
    usage.windows.push({
      name: t(lang, "usageSponsoredName"),
      display,
      aside: true,
    });
  }
  const budgetBalance = normalized.spendable
    ? normalized.spendable.budget
    : normalized.balance;
  const afterReset = normalized.spendable
    ? normalized.spendable.budgetAfterReset
    : null;
  let budgetDisplay = t(lang, "usageBudgetDisplay", {
    balance: formatCredits(budgetBalance),
  });
  if (afterReset !== null && afterReset > budgetBalance) {
    budgetDisplay += t(lang, "usageBudgetReset", {
      more: formatCredits(afterReset - budgetBalance),
    });
  }
  usage.windows.push({
    name: t(lang, "usageBudgetName"),
    unit: "credits",
    balance: budgetBalance,
    balanceText: formatCredits(budgetBalance),
    display: budgetDisplay,
    notModels: premiumIds,
  });
  const premiumBalance = normalized.spendable
    ? normalized.spendable.premium
    : unlocked
      ? normalized.premium?.credits > 0
        ? normalized.premium.credits
        : normalized.balance
      : 0;
  const premiumDisplay = unlocked
    ? t(lang, "usagePremiumDisplay", { balance: formatCredits(premiumBalance) })
    : t(lang, "usagePremiumLocked", { usd: unlockUsd });
  usage.windows.push({
    name: t(lang, "usagePremiumName"),
    unit: "credits",
    balance: unlocked ? premiumBalance : 0,
    balanceText: formatCredits(unlocked ? premiumBalance : 0),
    display: premiumDisplay,
    models: premiumIds,
  });
  if (cardActions === true) {
    usage.actions = [
      {
        id: "earn",
        label: t(lang, "actionEarnLabel"),
        confirm: t(lang, "actionEarnConfirm"),
      },
      { id: "topup", label: t(lang, "actionTopupLabel") },
    ];
  }
  return usage;
}

export function buildUsageError(message, lang = "en") {
  return {
    error: String(message ?? "").trim() || t(lang, "errGatewayUnavailable"),
    windows: [],
  };
}
