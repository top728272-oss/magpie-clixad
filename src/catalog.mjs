import {
  CATALOG_TIMEOUT_MS,
  DEFAULT_PREMIUM_UNLOCK_USD,
  ENDPOINTS,
  NPM_OPENAI_COMPATIBLE,
  PACK_RATE,
} from "./constants.mjs";
import { fetchJson, gatewayHeaders } from "./http.mjs";
import { t } from "./i18n.mjs";
import { FALLBACK_CATALOG_PAYLOAD } from "./snapshot.mjs";
import { formatCredits, parseTimestamp, toNumber, trimSlash } from "./util.mjs";

export function creditsToUsd(credits) {
  return (toNumber(credits, 0) * PACK_RATE.usd) / PACK_RATE.credits;
}

export function normalizeModel(raw) {
  const id = String(raw?.id ?? "").trim();
  if (!id) return null;
  const access =
    String(raw?.access ?? "budget").trim() === "premium" ? "premium" : "budget";
  const accessUntil = String(raw?.access_until ?? "").trim();
  const efforts = Array.isArray(raw?.efforts)
    ? raw.efforts.map((item) => String(item).trim()).filter(Boolean)
    : [];
  return {
    id,
    label: String(raw?.label ?? "").trim() || id,
    provider: String(raw?.provider ?? "").trim(),
    tier: String(raw?.tier ?? "").trim() || "cheap",
    adFundable:
      raw?.ad_fundable === undefined ? true : Boolean(raw.ad_fundable),
    access,
    accessUntil,
    accessUntilMs: parseTimestamp(accessUntil),
    contextWindow: toNumber(raw?.context_window, 0),
    openrouterSlug: String(raw?.openrouter_slug ?? "").trim(),
    creditsInput: toNumber(raw?.credits_per_mtoken_input, 0),
    creditsOutput: toNumber(raw?.credits_per_mtoken_output, 0),
    estCreditsPerTask: toNumber(raw?.est_credits_per_task, 0),
    estAdsPerTask: toNumber(raw?.est_ads_per_task, 0),
    free: raw?.free === true,
    efforts,
    defaultEffort: String(raw?.default_effort ?? "").trim(),
    autoMode: raw?.auto_mode === undefined ? true : Boolean(raw.auto_mode),
  };
}

export function normalizeCatalog(payload) {
  const rawModels = Array.isArray(payload?.data)
    ? payload.data
    : Array.isArray(payload?.models)
      ? payload.models
      : [];
  const seen = new Set();
  const models = [];
  for (const raw of rawModels) {
    const entry = normalizeModel(raw);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    models.push(entry);
  }
  const freeList = Array.isArray(payload?.free_models)
    ? payload.free_models.map((item) => String(item).trim()).filter(Boolean)
    : [];
  const freeSet = new Set(freeList);
  for (const entry of models) {
    if (freeSet.has(entry.id)) entry.free = true;
  }
  const retiredRaw =
    payload?.retired_models && typeof payload.retired_models === "object"
      ? payload.retired_models
      : {};
  const retiredModels = {};
  for (const [from, to] of Object.entries(retiredRaw)) {
    const target = String(to ?? "").trim();
    if (from && target && seen.has(target))
      retiredModels[String(from)] = target;
  }
  const unlockRaw = Number(payload?.premium_unlock_usd);
  return {
    models,
    byId: Object.fromEntries(models.map((entry) => [entry.id, entry])),
    retiredModels,
    freeModels: models.filter((entry) => entry.free).map((entry) => entry.id),
    premiumUnlockUsd:
      Number.isFinite(unlockRaw) && unlockRaw >= 0
        ? unlockRaw
        : DEFAULT_PREMIUM_UNLOCK_USD,
    grantPerAd: toNumber(payload?.grant_per_ad, 0),
    webSearchCredits: toNumber(payload?.web_search_credits, 0),
    webSearch: Boolean(payload?.capabilities?.web_search),
    cliLatest: String(payload?.cli_latest ?? "").trim(),
    taskShape:
      payload?.task_shape && typeof payload.task_shape === "object"
        ? payload.task_shape
        : null,
    source: "live",
  };
}

export function fallbackCatalog() {
  return { ...normalizeCatalog(FALLBACK_CATALOG_PAYLOAD), source: "fallback" };
}

export function isPremiumAccess(entry, now = Date.now()) {
  if (!entry) return false;
  if (entry.access === "premium") return true;
  if (
    entry.access === "budget" &&
    entry.accessUntilMs > 0 &&
    entry.accessUntilMs <= now
  )
    return true;
  return false;
}

export function premiumUnlocked(premium) {
  if (!premium || typeof premium !== "object") return false;
  return premium.unlocked === true || toNumber(premium.credits, 0) > 0;
}

export function premiumLocked(premium) {
  return !premiumUnlocked(premium);
}

export function premiumModelIds(catalogOrModels, now = Date.now()) {
  const models = Array.isArray(catalogOrModels)
    ? catalogOrModels
    : (catalogOrModels?.models ?? []);
  return models
    .filter((entry) => isPremiumAccess(entry, now))
    .map((entry) => entry.id);
}

export function gateCatalog(
  catalogOrModels,
  wallet,
  { now = Date.now() } = {},
) {
  const models = Array.isArray(catalogOrModels)
    ? catalogOrModels
    : (catalogOrModels?.models ?? []);
  const premium =
    wallet && typeof wallet === "object" ? wallet.premium : undefined;
  if (premiumUnlocked(premium)) return models.slice();
  return models.filter((entry) => !isPremiumAccess(entry, now));
}

function modelDescription(
  entry,
  { lang, premium, adsActive = false, freeTurns = 0 },
) {
  const parts = [];
  if (premium) parts.push(t(lang, "modelDescPremium"));
  if (adsActive && entry.free) {
    parts.push(
      t(lang, freeTurns > 0 ? "modelDescFreeActive" : "modelDescFreeUsed", {
        turns: formatCredits(freeTurns),
      }),
    );
  } else {
    parts.push(t(lang, "modelDescCredits"));
    if (entry.free) parts.push(t(lang, "modelDescFree"));
  }
  parts.push(
    t(lang, "modelDescPrice", {
      input: formatCredits(entry.creditsInput),
      output: formatCredits(entry.creditsOutput),
    }),
  );
  return parts.join(" ");
}

export function toMagpieModel(
  entry,
  base = {},
  { lang = "en", now = Date.now(), adsActive = false, freeTurns = 0 } = {},
) {
  const premium = isPremiumAccess(entry, now);
  const reasoning = entry.efforts.length > 0;
  const freeActive = adsActive && entry.free && !premium;
  const tag = premium
    ? t(lang, "modelTagPremium")
    : freeActive
      ? t(lang, freeTurns > 0 ? "modelTagFreeToday" : "modelTagFreeUsed")
      : t(lang, "modelTagCredits");
  const out = {
    ...base,
    id: entry.id,
    name: entry.label || entry.id,
    description: modelDescription(entry, {
      lang,
      premium,
      adsActive,
      freeTurns,
    }),
    limit: {
      ...(base?.limit ?? {}),
      context: entry.contextWindow || base?.limit?.context || 0,
    },
    reasoning,
    tool_call: true,
    modalities: { input: ["text", "image"] },
    cost: {
      input: creditsToUsd(entry.creditsInput),
      output: creditsToUsd(entry.creditsOutput),
      cache: { read: 0, write: 0 },
    },
    capabilities: {
      reasoning,
      toolcall: true,
      attachment: true,
      input: { text: true, image: true },
    },
    provider: {
      ...(base?.provider ?? {}),
      npm: NPM_OPENAI_COMPATIBLE,
    },
    tag,
  };
  if (reasoning) {
    out.variants = Object.fromEntries(
      entry.efforts.map((effort) => [effort, { reasoningEffort: effort }]),
    );
    if (entry.efforts.includes(entry.defaultEffort)) {
      out.options = {
        ...(base?.options ?? {}),
        reasoningEffort: entry.defaultEffort,
      };
    }
  }
  return out;
}

export function modelsFromCatalog(
  entries,
  {
    baseModels = {},
    lang = "en",
    now = Date.now(),
    adsActive = false,
    turnsLeft = {},
  } = {},
) {
  const out = {};
  for (const entry of entries) {
    out[entry.id] = toMagpieModel(entry, baseModels?.[entry.id] ?? {}, {
      lang,
      now,
      adsActive,
      freeTurns: toNumber(turnsLeft?.[entry.id], 0),
    });
  }
  return out;
}

export function fallbackModels(
  baseModels = {},
  {
    lang = "en",
    now = Date.now(),
    wallet,
    adsActive = false,
    turnsLeft = {},
  } = {},
) {
  const catalog = fallbackCatalog();
  const entries =
    wallet === undefined
      ? catalog.models
      : gateCatalog(catalog.models, wallet, { now });
  return modelsFromCatalog(entries, {
    baseModels,
    lang,
    now,
    adsActive,
    turnsLeft,
  });
}

export async function fetchCatalog(
  origin,
  {
    fetchImpl = globalThis.fetch,
    timeoutMs = CATALOG_TIMEOUT_MS,
    cliVersion = "",
  } = {},
) {
  const url = `${trimSlash(origin)}${ENDPOINTS.models}`;
  const payload = await fetchJson(url, {
    headers: gatewayHeaders({ cliVersion }),
    fetchImpl,
    timeoutMs,
  });
  const catalog = normalizeCatalog(payload);
  if (catalog.models.length === 0) throw new Error("empty catalog");
  return catalog;
}

export async function fetchPacks(
  origin,
  { fetchImpl = globalThis.fetch, timeoutMs = 15_000, cliVersion = "" } = {},
) {
  const payload = await fetchJson(`${trimSlash(origin)}${ENDPOINTS.packs}`, {
    headers: gatewayHeaders({ cliVersion }),
    fetchImpl,
    timeoutMs,
  });
  const packs = Array.isArray(payload?.packs) ? payload.packs : [];
  return {
    enabled: Boolean(payload?.enabled),
    packs: packs
      .map((pack) => {
        const id = String(pack?.id ?? "").trim();
        if (!id) return null;
        return {
          id,
          label: String(pack?.label ?? "").trim() || id,
          credits: toNumber(pack?.credits, 0),
          priceUsd: toNumber(pack?.price_usd, 0),
        };
      })
      .filter(Boolean),
  };
}
