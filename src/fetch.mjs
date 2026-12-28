import { gzipSync } from "node:zlib";

import {
  AD_SURFACE_NONE,
  AD_SURFACE_TERMINAL,
  CHAT_GZIP_CONTENT_TYPE,
  DEFAULT_PREMIUM_UNLOCK_USD,
  HEADER_AD_SURFACE,
  HEADER_CLIENT,
  HEADER_CONVERSATION,
  HEADER_SIGN_IN,
  LOADER_TIMEOUT_MS,
} from "./constants.mjs";
import { fallbackCatalog, isPremiumAccess, premiumLocked } from "./catalog.mjs";
import { clientTag } from "./http.mjs";
import { t } from "./i18n.mjs";
import { resolveGateway } from "./options.mjs";
import {
  formatCredits,
  formatUsd,
  isClixadErrorBody,
  normalizeGateway,
  parseJsonText,
  trimSlash,
} from "./util.mjs";

function pathAndSearch(input) {
  const raw =
    typeof input === "string" ? input : (input?.url ?? String(input ?? ""));
  try {
    const url = new URL(raw);
    return { path: url.pathname, search: url.search };
  } catch {
    const index = raw.indexOf("?");
    return {
      path: index >= 0 ? raw.slice(0, index) : raw,
      search: index >= 0 ? raw.slice(index) : "",
    };
  }
}

export function targetUrl(input, origin) {
  const { path, search } = pathAndSearch(input);
  let pathname = String(path ?? "").trim();
  if (!pathname) pathname = "/v1/chat/completions";
  if (pathname === "/v1" || pathname === "/v1/")
    pathname = "/v1/chat/completions";
  if (!pathname.startsWith("/v1/"))
    pathname = `/v1${pathname.startsWith("/") ? pathname : `/${pathname}`}`;
  return `${trimSlash(origin)}${pathname}${search}`;
}

export function extractModelName(body) {
  if (typeof body !== "string" || !body) return "";
  const parsed = parseJsonText(body);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== "object")
    return "";
  return typeof parsed.value.model === "string"
    ? parsed.value.model.trim()
    : "";
}

function bodyText(body) {
  if (typeof body === "string") return body;
  if (body instanceof Uint8Array) return new TextDecoder().decode(body);
  if (body instanceof ArrayBuffer)
    return new TextDecoder().decode(new Uint8Array(body));
  return "";
}

function parseRequestBody(body) {
  const text = bodyText(body);
  if (!text) return null;
  const parsed = parseJsonText(text);
  return parsed.ok &&
    parsed.value &&
    typeof parsed.value === "object" &&
    !Array.isArray(parsed.value)
    ? parsed.value
    : null;
}

function replayableBody(body) {
  return (
    typeof body === "string" ||
    body instanceof Uint8Array ||
    body instanceof ArrayBuffer
  );
}

function gzipBody(body) {
  if (typeof body === "string") return gzipSync(Buffer.from(body, "utf8"));
  if (body instanceof Uint8Array) return gzipSync(Buffer.from(body));
  if (body instanceof ArrayBuffer) return gzipSync(Buffer.from(body));
  return null;
}

export function translateErrorResponse(text, status, { lang = "en" } = {}) {
  const parsed = parseJsonText(text);
  const data =
    parsed.ok &&
    parsed.value &&
    typeof parsed.value === "object" &&
    !Array.isArray(parsed.value)
      ? parsed.value
      : null;
  if (data) {
    const rawError = data.error;
    if (typeof rawError === "string") {
      let message =
        typeof data.message === "string" && data.message.trim()
          ? data.message.trim()
          : rawError;
      if (
        rawError === "premium_locked" &&
        (!data.message || !data.message.trim())
      ) {
        message = t(lang, "premiumLockedDefault", {
          usd: formatUsd(
            data.premium?.unlock_usd ?? DEFAULT_PREMIUM_UNLOCK_USD,
          ),
        });
      }
      if (
        rawError === "maintenance" &&
        (!data.message || !data.message.trim())
      ) {
        message = t(lang, "errMaintenance");
      }
      return {
        body: { ...data, error: { message, type: rawError, code: rawError } },
        message,
        type: rawError,
        code: rawError,
      };
    }
    if (rawError && typeof rawError === "object") {
      const type = String(rawError.type ?? rawError.code ?? "error");
      const code = String(rawError.code ?? type);
      const message = String(rawError.message ?? code);
      return {
        body: { ...data, error: { message, type, code } },
        message,
        type,
        code,
      };
    }
    if (data.balance !== undefined && Array.isArray(data.free_models)) {
      let message = t(lang, "paywallNotEnough", {
        balance: formatCredits(data.balance),
        estimate: formatCredits(data.estimated_cost, "?"),
      });
      const models = data.free_models
        .map((item) => {
          const id = String(item?.id ?? "").trim();
          if (!id) return "";
          return item?.turns_left !== undefined
            ? `${id} (~${item.turns_left} turns)`
            : id;
        })
        .filter(Boolean)
        .join(", ");
      if (models) message += t(lang, "paywallFreeHint", { models });
      return {
        body: {
          ...data,
          error: { message, type: "paywall", code: "insufficient_credits" },
        },
        message,
        type: "paywall",
        code: "insufficient_credits",
      };
    }
  }
  const message =
    data && typeof data.message === "string" && data.message.trim()
      ? data.message.trim()
      : t(lang, "errEdgeBlocked", { status });
  const type = status >= 500 ? "upstream_error" : "edge_error";
  const code = status >= 500 ? "upstream_error" : "edge_blocked";
  return { body: { error: { message, type, code } }, message, type, code };
}

async function finalizeResponse(res, { lang = "en" } = {}) {
  if (res.ok) return res;
  const status = res.status;
  const text = await res.text();
  const contentType = res.headers.get("content-type") ?? "";
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  headers.delete("transfer-encoding");
  if (status === 401) {
    const jsonError = isClixadErrorBody(text);
    headers.set(HEADER_SIGN_IN, jsonError ? "expired" : "kept");
    if (!jsonError) {
      headers.set("content-type", contentType || "text/plain");
      return new Response(text, {
        status,
        statusText: res.statusText || "",
        headers,
      });
    }
    const translated = translateErrorResponse(text, status, { lang });
    headers.set("content-type", "application/json");
    return new Response(JSON.stringify(translated.body), {
      status,
      statusText: res.statusText || "",
      headers,
    });
  }
  const translated = translateErrorResponse(text, status, { lang });
  headers.set("content-type", "application/json");
  return new Response(JSON.stringify(translated.body), {
    status,
    statusText: res.statusText || "",
    headers,
  });
}

function premiumLockedResponse(lang, catalog) {
  const usd = formatUsd(
    catalog?.premiumUnlockUsd ?? DEFAULT_PREMIUM_UNLOCK_USD,
  );
  const message = t(lang, "premiumLocked", { usd });
  return new Response(
    JSON.stringify({
      error: { message, type: "premium_locked", code: "premium_locked" },
    }),
    {
      status: 403,
      headers: { "content-type": "application/json" },
    },
  );
}

function attachAdReport(res, adTask, ctx, adLayer) {
  const startedAt = Date.now();
  let done = false;
  const finish = (visibleMs) => {
    if (done) return;
    done = true;
    void Promise.resolve(adTask)
      .then((turn) => {
        if (turn?.asked) return adLayer.reportTurn({ ...ctx, turn, visibleMs });
        return null;
      })
      .catch(() => null);
  };
  if (res && res.ok && res.body) {
    const headers = new Headers(res.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");
    headers.delete("transfer-encoding");
    const stream = res.body.pipeThrough(
      new TransformStream({
        flush() {
          finish(Date.now() - startedAt);
        },
        cancel() {
          finish(Date.now() - startedAt);
        },
      }),
    );
    return new Response(stream, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  }
  finish(Date.now() - startedAt);
  return res;
}

export function createLoader(getAuth, options = {}, deps = {}) {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const lang = deps.lang ?? "en";
  const now = deps.now ?? (() => Date.now());
  const baseOrigin = normalizeGateway(options.gatewayUrl);
  const baseURL = `${baseOrigin}/v1`;

  return {
    baseURL,
    async fetch(input, init = {}) {
      const auth = await getAuth();
      const key = String(auth?.key ?? "").trim();
      if (!key) {
        throw Object.assign(new Error(t(lang, "errSignInExpired")), {
          signIn: "expired",
        });
      }
      const origin = resolveGateway(auth, options);
      const target = targetUrl(input, origin);
      const cliVersion = deps.cliVersionFor?.(origin) ?? "";
      const headers = new Headers(init?.headers ?? {});
      headers.delete("x-api-key");
      headers.delete("api-key");
      const sessionId = headers.get(HEADER_CONVERSATION) ?? "";
      headers.delete(HEADER_CONVERSATION);
      headers.set("authorization", `Bearer ${key}`);
      headers.set(HEADER_CLIENT, clientTag(cliVersion));

      let adMode = { active: false, reason: "disabled" };
      if (deps.adLayer) {
        try {
          adMode = await deps.adLayer.mode(origin, auth, { cliVersion });
        } catch {
          adMode = { active: false, reason: "mode_failed" };
        }
      }
      const surface = adMode.active ? AD_SURFACE_TERMINAL : AD_SURFACE_NONE;
      headers.set(HEADER_AD_SURFACE, surface);
      if (!headers.has("content-type") && init?.body !== undefined) {
        headers.set("content-type", "application/json");
      }

      const model = extractModelName(init?.body);
      if (model) {
        const catalog = deps.catalogPeek?.(origin) ?? fallbackCatalog();
        const entry = catalog.byId?.[model];
        if (entry && isPremiumAccess(entry, now())) {
          let wallet = null;
          try {
            wallet = deps.getWallet
              ? await deps.getWallet(auth, origin, surface)
              : null;
          } catch {
            wallet = null;
          }
          if (wallet && premiumLocked(wallet.premium)) {
            return premiumLockedResponse(lang, catalog);
          }
        }
      }

      let adTask = null;
      const method = String(init?.method ?? "GET").toUpperCase();
      if (
        adMode.active &&
        deps.adLayer &&
        method === "POST" &&
        pathAndSearch(target).path.endsWith("/chat/completions")
      ) {
        const body = parseRequestBody(init?.body);
        if (body && Array.isArray(body.messages)) {
          adTask = deps.adLayer
            .prepareTurn({
              origin,
              auth,
              messages: body.messages,
              sessionId,
              cliVersion,
            })
            .catch(() => null);
        }
      }

      const signal = init?.signal ?? AbortSignal.timeout(LOADER_TIMEOUT_MS);
      const requestInit = { ...init, headers, redirect: "error", signal };
      let res = await fetchImpl(target, requestInit);

      if (res.status === 403) {
        const peek = await res
          .clone()
          .text()
          .catch(() => "");
        if (!isClixadErrorBody(peek) && replayableBody(init?.body)) {
          const compressed = gzipBody(init.body);
          if (compressed) {
            const retryHeaders = new Headers(headers);
            retryHeaders.set("content-type", CHAT_GZIP_CONTENT_TYPE);
            retryHeaders.delete("content-length");
            res = await fetchImpl(target, {
              ...requestInit,
              headers: retryHeaders,
              body: compressed,
            });
          }
        }
      }

      const out = adTask
        ? attachAdReport(
            res,
            adTask,
            { origin, auth, cliVersion },
            deps.adLayer,
          )
        : res;
      return finalizeResponse(out, { lang });
    },
  };
}
