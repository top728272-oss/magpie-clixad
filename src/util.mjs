import { createHash } from "node:crypto";

import { DEFAULT_GATEWAY } from "./constants.mjs";
import { t } from "./i18n.mjs";

export function trimSlash(value) {
  return String(value ?? "")
    .trim()
    .replace(/\/+$/, "");
}

export function normalizeGateway(value) {
  const raw = trimSlash(value);
  return raw || DEFAULT_GATEWAY;
}

export function toNumber(value, fallback = 0) {
  if (typeof value === "number") return Number.isFinite(value) ? value : fallback;
  if (typeof value !== "string") return fallback;
  const n = Number(value.trim());
  return Number.isFinite(n) ? n : fallback;
}

export function sha256Hex(value) {
  return createHash("sha256").update(String(value), "utf8").digest("hex");
}

export function tokenFingerprint(token) {
  return sha256Hex(token).slice(0, 12);
}

export function maskToken(value) {
  const raw = String(value ?? "");
  if (!raw) return "<absent>";
  return `sha256:${sha256Hex(raw).slice(0, 10)} len=${raw.length}`;
}

export function formatCredits(value, fallback = "0") {
  const n = Number(value);
  if (value === null || value === undefined || !Number.isFinite(n)) return fallback;
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export function formatUsd(value, fallback = 3) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return `$${fallback}`;
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

export function parseTimestamp(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const raw = String(value ?? "").trim();
  if (!raw) return 0;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : 0;
}

export function nextUtcMidnight(now = Date.now()) {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

export function nextUtcMidnightIso(now = Date.now()) {
  return new Date(nextUtcMidnight(now)).toISOString();
}

export function parseJsonText(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, value: null };
  }
}

export function isClixadErrorBody(text) {
  const parsed = parseJsonText(text);
  if (!parsed.ok) return false;
  const data = parsed.value;
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  return typeof data.error === "string" || (data.error && typeof data.error === "object");
}

export function parseErrorBody(body) {
  const text = String(body ?? "");
  const parsed = parseJsonText(text);
  if (parsed.ok && parsed.value && typeof parsed.value === "object") {
    const data = parsed.value;
    const waitlistUrl = typeof data.waitlist_url === "string" ? data.waitlist_url.trim() : "";
    if (typeof data.error === "string") {
      const message =
        typeof data.message === "string" && data.message.trim() ? data.message.trim() : data.error;
      return { message, code: data.error, waitlistUrl };
    }
    if (data.error && typeof data.error === "object") {
      return {
        message: String(data.error.message ?? data.error.code ?? "").trim(),
        code: String(data.error.code ?? data.code ?? "").trim(),
        waitlistUrl,
      };
    }
    if (typeof data.message === "string") {
      return { message: data.message.trim(), code: String(data.code ?? "").trim(), waitlistUrl };
    }
  }
  return { message: text.slice(0, 300).trim(), code: "", waitlistUrl: "" };
}

export function describeError(err, { lang = "en", gateway = "" } = {}) {
  const status = toNumber(err?.status, 0);
  const upstream = String(err?.upstream?.message ?? err?.data?.message ?? "").trim();
  const vendor = upstream && !upstream.startsWith("<") ? upstream : "";
  const raw = String(err?.message ?? err ?? "");
  const code = String(err?.code ?? err?.upstream?.code ?? err?.data?.error ?? "").trim();

  if (code === "login_unavailable" || code === "unknown_session") {
    return t(lang, code === "unknown_session" ? "errUnknownSession" : "errLoginUnavailable");
  }
  if (code === "signup_closed") {
    const waitlist = err?.upstream?.waitlistUrl || err?.data?.waitlist_url || "";
    return t(lang, "errSignupClosed", {
      message: vendor || raw,
      waitlist: waitlist ? t(lang, "errWaitlist", { url: waitlist }) : "",
    });
  }
  if (status === 401) {
    return gateway
      ? t(lang, "errTokenInvalid", { status, gateway })
      : t(lang, "errSignInExpired");
  }
  if (status === 403) return vendor || t(lang, "errForbidden");
  if (status === 429) return vendor || t(lang, "errRateLimited");
  if (status === 503 && code === "maintenance") return vendor || t(lang, "errMaintenance");
  if (status >= 500) return vendor || t(lang, "errUpstream", { status });
  if (/timeout|timed out|abort/i.test(`${err?.name ?? ""} ${raw}`)) return t(lang, "errTimeout");
  if (/fetch failed|network|econn|enotfound|etimedout|econnreset/i.test(raw)) {
    return t(lang, "errGatewayUnavailable");
  }
  return raw || t(lang, "errSignInExpired");
}

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error("cancelled"), { name: "AbortError" }));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(Object.assign(new Error("cancelled"), { name: "AbortError" }));
    };
    function cleanup() {
      signal?.removeEventListener?.("abort", onAbort);
    }
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}
