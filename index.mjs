import {
  claimStreak,
  createHandoff,
  fetchSettings,
  fetchWallet,
  networkImpression,
  pollDevice,
  reportDirectImpressions,
  reportSponsorViews,
  sponsorDirect,
  startDevice,
} from "./src/api.mjs";
import {
  adsConsent,
  conversationFor,
  createAdLayer,
  extractUserTurn,
  parseGravityCard,
  parseLines,
  parseMeasure,
  redactAdContext,
} from "./src/ads.mjs";
import {
  fallbackCatalog,
  fallbackModels,
  fetchCatalog,
  fetchPacks,
  gateCatalog,
  isPremiumAccess,
  modelsFromCatalog,
  normalizeCatalog,
  premiumLocked,
  premiumModelIds,
  premiumUnlocked,
} from "./src/catalog.mjs";
import { checkinFailure, checkinOutcome } from "./src/checkin.mjs";
import { readCliConfig, resolveCliConfigPath } from "./src/cli-config.mjs";
import {
  AD_COLS,
  AD_FORMATS,
  AD_MIN_GRAVITY_INTERVAL_MS,
  AD_SURFACE,
  AD_SURFACE_NONE,
  AD_SURFACE_TERMINAL,
  AD_TURN_DEDUPE_MS,
  CATALOG_TIMEOUT_MS,
  CATALOG_TTL_MS,
  CLIENT_FALLBACK_VERSION,
  DEFAULT_DASHBOARD,
  DEFAULT_GATEWAY,
  FALLBACK_SNAPSHOT_DATE,
  HEADER_CONVERSATION,
  NPM_OPENAI_COMPATIBLE,
  PROVIDER,
  USAGE_TIMEOUT_MS,
  VERSION,
  WALLET_TTL_ERR_MS,
  WALLET_TTL_OK_MS,
} from "./src/constants.mjs";
import { createLoader, translateErrorResponse } from "./src/fetch.mjs";
import { ICON_DATA_URI } from "./src/icon.mjs";
import { resolveLang, t } from "./src/i18n.mjs";
import { createMethods } from "./src/login.mjs";
import {
  accountKey,
  resolveDashboard,
  resolveGateway,
  resolveOptions,
} from "./src/options.mjs";
import { buildUsage, buildUsageError, normalizeWallet } from "./src/usage.mjs";
import {
  describeError,
  formatCredits,
  isClixadErrorBody,
  nextUtcMidnight,
  normalizeGateway,
} from "./src/util.mjs";

export const ClixadPlugin = async (input = {}, options = {}) => {
  const opts = resolveOptions(input, options);
  const lang = resolveLang(opts);
  const fetchImpl = globalThis.fetch;
  const now = () => Date.now();
  const catalogCache = new Map();
  const walletCache = new Map();

  const log = async (level, message) => {
    try {
      await input?.client?.app?.log?.({
        body: { service: "magpie-clixad", level, message },
      });
    } catch {
      void 0;
    }
    if (opts.debug) console.error(`[magpie-clixad] ${level}: ${message}`);
  };

  const adLayer = createAdLayer({ fetchImpl, now, log, options: opts });

  function catalogPeek(origin) {
    return catalogCache.get(origin)?.value ?? null;
  }

  function cliVersionFor(origin) {
    return catalogPeek(origin)?.cliLatest ?? "";
  }

  async function loadCatalog(origin, { force = false } = {}) {
    const hit = catalogCache.get(origin);
    if (hit && !force && now() - hit.at < CATALOG_TTL_MS) return hit.value;
    const value = await fetchCatalog(origin, {
      fetchImpl,
      timeoutMs: CATALOG_TIMEOUT_MS,
      cliVersion: hit?.value?.cliLatest ?? "",
    });
    catalogCache.set(origin, { at: now(), value });
    return value;
  }

  function walletKey(auth, origin, surface) {
    return `${accountKey(auth, origin)}|${surface}`;
  }

  async function loadWallet(
    auth,
    origin,
    surface = AD_SURFACE_NONE,
    { force = false } = {},
  ) {
    const key = walletKey(auth, origin, surface);
    const hit = walletCache.get(key);
    if (hit && !force) {
      if (hit.pending) return hit.pending;
      const ttl = hit.error ? WALLET_TTL_ERR_MS : WALLET_TTL_OK_MS;
      if (now() - hit.at < ttl) {
        if (hit.error) throw hit.error;
        return hit.value;
      }
    }
    const task = fetchWallet(origin, auth.key, {
      premium: true,
      cliVersion: cliVersionFor(origin),
      surface,
      fetchImpl,
      timeoutMs: USAGE_TIMEOUT_MS,
    })
      .then((payload) => {
        const value = normalizeWallet(payload);
        walletCache.set(key, { at: now(), value, error: null, pending: null });
        return value;
      })
      .catch((err) => {
        walletCache.set(key, {
          at: now(),
          value: hit?.value ?? null,
          error: err,
          pending: null,
        });
        throw err;
      });
    walletCache.set(key, {
      at: hit?.at ?? 0,
      value: hit?.value ?? null,
      error: hit?.error ?? null,
      pending: task,
    });
    return task;
  }

  function invalidateWallet(auth, origin) {
    const prefix = `${accountKey(auth, origin)}|`;
    for (const key of walletCache.keys()) {
      if (key.startsWith(prefix)) walletCache.delete(key);
    }
  }

  async function adModeFor(auth, origin) {
    try {
      return await adLayer.mode(origin, auth, {
        cliVersion: cliVersionFor(origin),
      });
    } catch (err) {
      await log("warn", `ad mode unavailable: ${err?.message ?? err}`);
      return { active: false, reason: "mode_failed" };
    }
  }

  function surfaceOf(mode) {
    return mode?.active ? AD_SURFACE_TERMINAL : AD_SURFACE_NONE;
  }

  async function catalogForUsage(origin) {
    try {
      return await loadCatalog(origin);
    } catch (err) {
      await log(
        "warn",
        `catalog unavailable for usage: ${err?.status ?? ""} ${err?.message ?? err}`,
      );
      return catalogPeek(origin) ?? fallbackCatalog();
    }
  }

  const provider = {
    id: PROVIDER,
    async models(p, ctx = {}) {
      const auth = ctx?.auth;
      const baseModels = p?.models ?? {};
      const nowMs = now();
      if (!auth?.key) return fallbackModels(baseModels, { lang, now: nowMs });
      const origin = resolveGateway(auth, opts);
      const mode = await adModeFor(auth, origin);
      const surface = surfaceOf(mode);
      const [catalogResult, walletResult] = await Promise.allSettled([
        loadCatalog(origin),
        loadWallet(auth, origin, surface),
      ]);
      let catalog = null;
      let catalogError = null;
      if (catalogResult.status === "fulfilled") {
        catalog = catalogResult.value;
      } else {
        catalogError = catalogResult.reason;
        catalog = catalogPeek(origin) ?? fallbackCatalog();
        await log(
          "warn",
          `catalog fallback: ${catalogError?.status ?? ""} ${catalogError?.message ?? catalogError}`,
        );
      }
      if (walletResult.status === "rejected") {
        const err = walletResult.reason;
        if (err?.status === 401 || err?.code === "unauthorized") {
          throw Object.assign(new Error(t(lang, "errSignInExpired")), {
            signIn: "expired",
          });
        }
        await log(
          "warn",
          `wallet unavailable for model gating: ${err?.status ?? ""} ${err?.message ?? err}`,
        );
        const entries = gateCatalog(catalog.models, null, { now: nowMs });
        return modelsFromCatalog(entries, { baseModels, lang, now: nowMs });
      }
      const wallet = walletResult.value;
      const entries = gateCatalog(catalog.models, wallet, { now: nowMs });
      return modelsFromCatalog(entries, {
        baseModels,
        lang,
        now: nowMs,
        adsActive: Boolean(mode?.active),
        turnsLeft: wallet?.free?.turnsLeft ?? {},
      });
    },
  };

  async function usage(getAuth) {
    const auth = await getAuth();
    if (!auth?.key) return buildUsageError(t(lang, "errSignInExpired"), lang);
    const origin = resolveGateway(auth, opts);
    const mode = await adModeFor(auth, origin);
    const surface = surfaceOf(mode);
    try {
      const [wallet, catalog] = await Promise.all([
        loadWallet(auth, origin, surface),
        catalogForUsage(origin),
      ]);
      const user = String(
        auth.metadata?.email || auth.metadata?.login || "",
      ).trim();
      return buildUsage({
        wallet,
        catalog,
        user,
        lang,
        now: now(),
        cardActions: input?.magpie?.cardActions === true,
        adsActive: Boolean(mode?.active),
        adsEnabled: opts.ads,
        adState: adLayer.snapshot(auth, origin),
      });
    } catch (err) {
      await log(
        "warn",
        `usage unavailable: ${err?.status ?? ""} ${err?.message ?? err}`,
      );
      const value = buildUsageError(describeError(err, { lang }), lang);
      if (err?.status === 401) value.signIn = "expired";
      return value;
    }
  }

  async function checkin(getAuth) {
    const auth = await getAuth();
    if (!auth?.key) {
      return {
        outcome: "failed",
        message: t(lang, "errSignInExpired"),
        signIn: "expired",
      };
    }
    const origin = resolveGateway(auth, opts);
    const mode = await adModeFor(auth, origin);
    let payload;
    try {
      payload = await claimStreak(origin, auth.key, {
        cliVersion: cliVersionFor(origin),
        surface: surfaceOf(mode),
        fetchImpl,
      });
    } catch (err) {
      return checkinFailure(err, { lang });
    }
    const out = checkinOutcome(payload, { lang });
    if (out.outcome === "claimed") {
      invalidateWallet(auth, origin);
    }
    return out;
  }

  async function action(getAuth, _provider, { id } = {}) {
    const auth = await getAuth();
    if (!auth?.key) throw new Error(t(lang, "errSignInExpired"));
    const origin = resolveGateway(auth, opts);
    const dashboard = resolveDashboard(auth, opts);
    if (id === "topup") return { url: dashboard };
    if (id === "earn") {
      try {
        const mode = await adModeFor(auth, origin);
        const code = await createHandoff(origin, auth.key, {
          cliVersion: cliVersionFor(origin),
          surface: surfaceOf(mode),
          fetchImpl,
        });
        return {
          url: code ? `${dashboard}/?c=${encodeURIComponent(code)}` : dashboard,
        };
      } catch (err) {
        await log(
          "warn",
          `handoff unavailable: ${err?.status ?? ""} ${err?.message ?? err}`,
        );
        return { url: dashboard };
      }
    }
    throw new Error(t(lang, "errUnknownAction", { id: String(id ?? "") }));
  }

  return {
    config: async (cfg) => {
      cfg.provider ??= {};
      cfg.provider[PROVIDER] ??= {
        name: t(lang, "providerName"),
        npm: NPM_OPENAI_COMPATIBLE,
        api: `${opts.gatewayUrl}/v1`,
        models: fallbackModels({}, { lang, now: now() }),
      };
    },

    "chat.headers": async (input, output) => {
      const providerId = String(input?.model?.providerID ?? "");
      if (providerId && providerId !== PROVIDER) return;
      const sessionId = String(input?.sessionID ?? "").trim();
      if (!sessionId) return;
      output.headers ??= {};
      output.headers[HEADER_CONVERSATION] = sessionId;
    },

    auth: {
      provider: PROVIDER,
      methods: createMethods({ options: opts, deps: { fetchImpl } }),
      loader: async (getAuth) =>
        createLoader(getAuth, opts, {
          fetchImpl,
          lang,
          now,
          catalogPeek,
          cliVersionFor,
          adLayer,
          getWallet: (auth, origin, surface) =>
            loadWallet(auth, origin, surface ?? AD_SURFACE_NONE),
        }),
      usage,
      checkin,
      action,
      icon: ICON_DATA_URI,
    },

    provider,
  };
};

export const _internal = {
  resolveOptions,
  resolveGateway,
  resolveDashboard,
  accountKey,
  normalizeGateway,
  fallbackCatalog,
  fallbackModels,
  normalizeCatalog,
  modelsFromCatalog,
  gateCatalog,
  premiumModelIds,
  premiumLocked,
  premiumUnlocked,
  isPremiumAccess,
  fetchCatalog,
  fetchWallet,
  fetchPacks,
  fetchSettings,
  sponsorDirect,
  reportDirectImpressions,
  reportSponsorViews,
  networkImpression,
  startDevice,
  pollDevice,
  createHandoff,
  claimStreak,
  createMethods,
  createLoader,
  createAdLayer,
  adsConsent,
  redactAdContext,
  extractUserTurn,
  conversationFor,
  parseGravityCard,
  parseLines,
  parseMeasure,
  buildUsage,
  buildUsageError,
  normalizeWallet,
  checkinOutcome,
  checkinFailure,
  translateErrorResponse,
  isClixadErrorBody,
  readCliConfig,
  resolveCliConfigPath,
  formatCredits,
  nextUtcMidnight,
  describeError,
  ICON_DATA_URI,
  VERSION,
  FALLBACK_SNAPSHOT_DATE,
  CLIENT_FALLBACK_VERSION,
  AD_SURFACE,
  AD_SURFACE_NONE,
  AD_SURFACE_TERMINAL,
  AD_FORMATS,
  AD_COLS,
  AD_MIN_GRAVITY_INTERVAL_MS,
  AD_TURN_DEDUPE_MS,
  CATALOG_TIMEOUT_MS,
  USAGE_TIMEOUT_MS,
  DEFAULT_GATEWAY,
  DEFAULT_DASHBOARD,
  PROVIDER,
  NPM_OPENAI_COMPATIBLE,
};
