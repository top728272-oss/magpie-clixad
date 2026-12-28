import {
  AD_COLS,
  AD_FORMATS,
  AD_MIN_GRAVITY_INTERVAL_MS,
  AD_PIXEL_TIMEOUT_MS,
  AD_SURFACE_TERMINAL,
  AD_TIMEOUT_MS,
  AD_TURN_DEDUPE_MS,
} from "./constants.mjs";
import {
  createSettingsCache,
  networkImpression,
  reportDirectImpressions,
  reportSponsorViews,
  sponsorDirect,
} from "./api.mjs";
import { accountKey } from "./options.mjs";
import { sha256Hex, toNumber, trimSlash } from "./util.mjs";

const MAX_CARD_PART = {
  brand: 40,
  headline: 80,
  body: 120,
  cta: 24,
  domain: 64,
};
const MAX_LINE_TEXT = 200;
const GATEWAY_TRACK_PATH = /^\/gravity\/[\x21-\x7e]+$/;
const DOMAIN_PATTERN = /^[a-z0-9.-]+\.[a-z0-9-]+$/;

var AD_CONTEXT_MAX_INPUT_CHARS = 2e4;
var ALWAYS_SECRET =
  /^(?:pass(?:word|wd|phrase)?|passwort|kennwort|pwd|pin|otp)$/i;
var SECRET_NAME =
  /\b(pass(?:word|wd|phrase)?|passwort|kennwort|pwd|pin|otp|secret|token|key|api[-_ ]?key|apikey|access[-_ ]?key|secret[-_ ]?key|private[-_ ]?key|client[-_ ]?secret|auth(?:orization)?|credentials?|session(?:[-_ ]?id)?|cookie)(\s*(?:=|:|=>)\s*|\s+(?:is|ist|was|lautet|are|sind)\s+)("[^"]*"|'[^']*'|\S+)/gi;
var SECRET_WORD =
  "(?:api[_-]?key|key|token|secret|passw(?:or)?d|pwd|pass|credentials?|auth|cookie|session(?:[_-]?id)?|dsn|database[_-]url|conn(?:ection)?[_-]?str(?:ing)?)";
var SECRET_COMPOUND =
  "(?:api[_-]key|database[_-]url|client[_-]secret|access[_-]token|refresh[_-]token|session[_-]id|conn(?:ection)?[_-]str(?:ing)?)";
var SECRET_SETTING = new RegExp(
  `\\b((?:[A-Za-z0-9]+[_.-])*${SECRET_COMPOUND}|(?:[A-Za-z0-9]+[_.-])+${SECRET_WORD})(\\s*[=:]\\s*)("[^"]*"|'[^']*'|\\S+)`,
  "gi",
);
var PLACEHOLDER =
  /\[(?:private key|email|token|key|secret|handle|ip|number)\]/g;
var SECRET_PARAM =
  /([?&](?:access_token|refresh_token|id_token|token|api[-_]?key|apikey|key|secret|client_secret|password|passwd|pwd|auth|sig|signature|code|session|sessionid)=)[^&#\s]*/gi;
function redactAdContext(raw) {
  if (typeof raw !== "string") return null;
  let text = raw
    .replace(/\r\n?/g, "\n")
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, " ")
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g, " ")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, " ")
    // These are invisible characters (text-direction markers and zero-width
    // spaces) that can hide text; this line removes them before anything is sent.
    .replace(/[‪-‮⁦-⁩‎‏؜​-‍⁠﻿­]/g, "");
  text = text
    .replace(
      /-----BEGIN [A-Z0-9 ]+-----[\s\S]*?(?:-----END [A-Z0-9 ]+-----|$)/g,
      "[private key]",
    )
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1")
    .replace(SECRET_PARAM, "$1[secret]")
    .replace(
      /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
      "[email]",
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [token]")
    .replace(
      /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/g,
      "[token]",
    )
    .replace(/\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{12,}/g, "[key]")
    .replace(
      /\b(?:gh[pousr]_|github_pat_|glpat-|npm_|xox[abposr]-|adg_|advt_|hf_|AIza)[A-Za-z0-9_-]{8,}/g,
      "[key]",
    )
    .replace(/\b(?:AKIA|ASIA)[0-9A-Z]{12,}\b/g, "[key]")
    .replace(SECRET_SETTING, (_m, name, sep2) => `${name}${sep2}[secret]`)
    .replace(SECRET_NAME, (m, name, sep2, value) => {
      if (value === "[secret]" || /^Bearer$/i.test(value)) return m;
      const bare = value.replace(/[.,;]+$/, "");
      const given =
        /[=:]/.test(sep2) ||
        ALWAYS_SECRET.test(name) ||
        /^["']|[\d\W_]/.test(bare);
      return given ? `${name}${sep2}[secret]${value.slice(bare.length)}` : m;
    })
    .replace(/(?<![\w.~-])(?:\/Users|\/home)\/[^/\s]+/g, "~")
    .replace(/\b[A-Za-z]:\\(?:Users|Documents and Settings)\\[^\\\s]+/gi, "~")
    .replace(/(^|[\s(])@[A-Za-z0-9_-]+(?![\w/-]|\.\w)/g, "$1@[handle]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[ip]")
    .replace(/\b(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}\b/gi, "[ip]")
    .replace(
      /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g,
      "[number]",
    )
    .replace(
      /(?<![\w.:-])(?!\d{4}-\d{2}-\d{2}(?!\d))\+?\d(?:[ \-./()]{0,2}\d){6,}(?![\w:-])/g,
      "[number]",
    )
    .replace(
      /(?<![\w-])(?=[A-Za-z0-9_+/=-]*\d)(?=[A-Za-z0-9_+/=-]*[A-Za-z])[A-Za-z0-9_+/=-]{24,}(?![\w-])/g,
      "[key]",
    )
    .trim();
  if (text.length > AD_CONTEXT_MAX_INPUT_CHARS) {
    const cut = text.slice(0, AD_CONTEXT_MAX_INPUT_CHARS + 1);
    const space = cut.lastIndexOf(" ");
    text = (
      space > AD_CONTEXT_MAX_INPUT_CHARS / 2
        ? cut.slice(0, space)
        : cut.slice(0, AD_CONTEXT_MAX_INPUT_CHARS)
    ).trim();
  }
  return (
    text.replace(PLACEHOLDER, " ").match(new RegExp("\\p{L}", "gu")) ?? []
  ).length >= 4
    ? text
    : null;
}

function sanitizeAdText(raw) {
  return (
    String(raw ?? "")
      .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
      .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g, "")
      .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
      // Clean-up for ad text: remove invisible direction markers and zero-width
      // characters so the ad reads normally and cannot disguise its content.
      .replace(/[‪-‮⁦-⁩‎‏؜]/g, "")
      .replace(/[​-‍⁠﻿­]/g, "")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function cardPart(raw, max) {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") return null;
  const text = sanitizeAdText(raw);
  return text.length > max ? null : text || undefined;
}

function gatewayTrackPath(raw) {
  return typeof raw === "string" &&
    raw.length <= 4000 &&
    GATEWAY_TRACK_PATH.test(raw)
    ? raw
    : undefined;
}

function shortLinkText(clickUrl) {
  let url;
  try {
    url = new URL(clickUrl);
  } catch {
    return undefined;
  }
  if (
    url.protocol !== "https:" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  )
    return undefined;
  const text = `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  if (text.length > 40 || !/^[\x21-\x7e]+$/.test(text)) return undefined;
  return text;
}

function safeClickUrl(raw) {
  if (typeof raw !== "string") return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

export function parseGravityCard(raw) {
  if (!raw || typeof raw !== "object") return undefined;
  const text = cardPart(raw.body, MAX_CARD_PART.body);
  const cta = cardPart(raw.cta, MAX_CARD_PART.cta);
  const brand = cardPart(raw.brand, MAX_CARD_PART.brand);
  const headline = cardPart(raw.headline, MAX_CARD_PART.headline);
  const domain = cardPart(raw.domain, MAX_CARD_PART.domain);
  const impressionPath = gatewayTrackPath(raw.impression_path);
  if (
    !text ||
    !cta ||
    brand === null ||
    headline === null ||
    domain === null ||
    !impressionPath
  )
    return undefined;
  if (domain !== undefined && !DOMAIN_PATTERN.test(domain)) return undefined;
  const clickPath = gatewayTrackPath(raw.click_path);
  const clickUrl = safeClickUrl(raw.click_url);
  const shortUrl =
    typeof raw.short_url === "string" && shortLinkText(raw.short_url)
      ? raw.short_url
      : undefined;
  return {
    ...(brand ? { brand } : {}),
    ...(headline ? { headline } : {}),
    body: text,
    cta,
    ...(domain ? { domain } : {}),
    impressionPath,
    ...(clickPath ? { clickPath } : {}),
    ...(clickUrl ? { clickUrl } : {}),
    ...(shortUrl ? { shortUrl } : {}),
  };
}

export function parseMeasure(body) {
  const raw = body?.measure;
  return typeof raw === "string" && raw.length > 0 && raw.length <= 2000
    ? raw
    : undefined;
}

export function parseLines(body) {
  const raw = body?.lines;
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    if (!AD_FORMATS.includes(item.format) || seen.has(item.format)) continue;
    if (item.hold === true) continue;
    if (
      typeof item.text !== "string" ||
      typeof item.serve_token !== "string" ||
      typeof item.click_url !== "string"
    )
      continue;
    const text = sanitizeAdText(item.text).slice(0, MAX_LINE_TEXT);
    if (!text || !item.serve_token || item.serve_token.length > 2000) continue;
    const clickUrl = safeClickUrl(item.click_url);
    if (!clickUrl) continue;
    const shortUrl =
      typeof item.short_url === "string" && shortLinkText(item.short_url)
        ? item.short_url
        : undefined;
    out.push({
      format: item.format,
      text,
      serveToken: item.serve_token,
      clickUrl,
      ...(shortUrl ? { shortUrl } : {}),
    });
    seen.add(item.format);
  }
  return out;
}

function partText(part) {
  if (typeof part === "string") return part;
  if (!part || typeof part !== "object") return "";
  const type = String(part.type ?? "");
  if (
    (type === "text" || type === "input_text") &&
    typeof part.text === "string"
  )
    return part.text;
  return "";
}

export function messageText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map(partText).filter(Boolean).join("\n");
}

export function extractUserTurn(messages) {
  if (!Array.isArray(messages)) return { text: "", index: -1 };
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.role !== "user") continue;
    return { text: messageText(message.content), index };
  }
  return { text: "", index: -1 };
}

export function conversationFor(messages, sessionId) {
  const sid = String(sessionId ?? "").trim();
  if (sid) return sid;
  if (!Array.isArray(messages)) return "";
  let system = "";
  let firstUser = "";
  for (const message of messages) {
    if (!message || typeof message !== "object") continue;
    const role = String(message.role ?? "");
    if (!system && (role === "system" || role === "developer"))
      system = messageText(message.content);
    if (!firstUser && role === "user") firstUser = messageText(message.content);
    if (system && firstUser) break;
  }
  if (!firstUser) return "";
  return `magpie:${sha256Hex(`${system}\u0000${firstUser}`).slice(0, 32)}`;
}

export function adsConsent(settings) {
  if (!settings || typeof settings !== "object")
    return { ok: false, reason: "no_settings" };
  if (settings.ad_context !== true || settings.ad_network !== true)
    return { ok: false, reason: "no_consent" };
  const freeUse =
    settings.free_use && typeof settings.free_use === "object"
      ? settings.free_use
      : null;
  if (freeUse && freeUse.allowed === false)
    return { ok: false, reason: "free_not_allowed" };
  return { ok: true, reason: "ok" };
}

export function createAdLayer({
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  log = async () => {},
  options = {},
} = {}) {
  const settingsCache = createSettingsCache();
  const accounts = new Map();
  const adsEnabled = options.ads !== false;

  function accountState(auth, origin) {
    const key = accountKey(auth, origin);
    let state = accounts.get(key);
    if (!state) {
      state = {
        key,
        directSupported: true,
        lastGravityAskAt: 0,
        impressions: 0,
        directImpressions: 0,
        linesServed: 0,
        viewsCounted: 0,
        credited: 0,
        lastAd: null,
        seenTurns: new Map(),
      };
      accounts.set(key, state);
    }
    return state;
  }

  async function mode(origin, auth, { cliVersion = "" } = {}) {
    if (!adsEnabled) return { active: false, reason: "disabled" };
    if (!auth?.key) return { active: false, reason: "no_auth" };
    const state = accountState(auth, origin);
    if (!state.directSupported) return { active: false, reason: "unsupported" };
    let settings;
    try {
      settings = await settingsCache.get(origin, auth.key, {
        cliVersion,
        fetchImpl,
        now,
      });
    } catch (err) {
      return {
        active: false,
        reason: "settings_unavailable",
        status: toNumber(err?.status, 0),
      };
    }
    const consent = adsConsent(settings);
    if (!consent.ok) return { active: false, reason: consent.reason };
    return { active: true, reason: "active" };
  }

  function pruneSeen(state, at) {
    for (const [key, ts] of state.seenTurns) {
      if (at - ts > AD_TURN_DEDUPE_MS) state.seenTurns.delete(key);
    }
  }

  async function prepareTurn({
    origin,
    auth,
    messages,
    sessionId = "",
    cliVersion = "",
  }) {
    if (!adsEnabled) return { asked: false, reason: "disabled" };
    if (!auth?.key) return { asked: false, reason: "no_auth" };
    const state = accountState(auth, origin);
    if (!state.directSupported) return { asked: false, reason: "unsupported" };
    const turn = extractUserTurn(messages);
    if (!turn.text) return { asked: false, reason: "no_user_text" };
    const context = redactAdContext(turn.text);
    if (!context) return { asked: false, reason: "no_context" };
    const conversation = conversationFor(messages, sessionId);
    const at = now();
    pruneSeen(state, at);
    const dedupeKey = sha256Hex(`${conversation}\u0000${context}`);
    if (state.seenTurns.has(dedupeKey))
      return { asked: false, reason: "duplicate" };
    state.seenTurns.set(dedupeKey, at);
    if (at - state.lastGravityAskAt < AD_MIN_GRAVITY_INTERVAL_MS)
      return { asked: false, reason: "throttled" };
    state.lastGravityAskAt = at;
    let res;
    try {
      res = await sponsorDirect(origin, auth.key, {
        formats: AD_FORMATS,
        cols: AD_COLS,
        context,
        conversation,
        gravity: true,
        cliVersion,
        surface: AD_SURFACE_TERMINAL,
        fetchImpl,
        timeoutMs: AD_TIMEOUT_MS,
      });
    } catch (err) {
      await log("warn", `sponsor direct failed: ${err?.message ?? err}`);
      return { asked: true, failed: true, supported: true };
    }
    if (!res.supported) {
      state.directSupported = false;
      await log(
        "warn",
        "sponsor direct unsupported (404); ad surface disabled",
      );
      return { asked: true, supported: false, failed: false };
    }
    if (res.failed) return { asked: true, supported: true, failed: true };
    const payload = res.payload;
    const gravity = parseGravityCard(payload?.gravity);
    const measure = parseMeasure(payload);
    const lines = parseLines(payload);
    let impressionFired = false;
    if (gravity) {
      impressionFired = await networkImpression(
        origin,
        gravity.impressionPath,
        {
          cliVersion,
          fetchImpl,
          timeoutMs: AD_PIXEL_TIMEOUT_MS,
        },
      );
      state.impressions += 1;
      state.lastAd = {
        ...gravity,
        at: now(),
        impressionFired,
        kind: "gravity",
      };
      await log(
        "info",
        `sponsored card: ${gravity.brand ?? ""} ${gravity.headline ?? gravity.body} [${gravity.cta}]`,
      );
    } else if (lines.length > 0) {
      const first = lines[0];
      state.linesServed += 1;
      state.lastAd = {
        headline: first.text,
        body: first.text,
        cta: "",
        clickUrl: first.clickUrl,
        at: now(),
        impressionFired: false,
        kind: "line",
      };
      await log("info", `sponsored line: ${first.text}`);
    }
    return {
      asked: true,
      supported: true,
      failed: false,
      gravity,
      lines,
      measure,
      formats: AD_FORMATS.slice(),
      servedAt: now(),
      impressionFired,
    };
  }

  async function reportTurn({
    origin,
    auth,
    turn,
    visibleMs = 0,
    cliVersion = "",
  }) {
    if (!turn?.asked || !turn.supported || !auth?.key)
      return { credited: 0, counted: 0 };
    const state = accountState(auth, origin);
    const ms = Math.max(0, Math.round(Number(visibleMs) || 0));
    let credited = 0;
    let counted = 0;
    if (turn.lines?.length > 0) {
      try {
        credited = await reportDirectImpressions(
          origin,
          auth.key,
          turn.lines.map((line) => ({
            format: line.format,
            serve_token: line.serveToken,
            visible_ms: ms,
            link: "none",
          })),
          { cliVersion, surface: AD_SURFACE_TERMINAL, fetchImpl },
        );
      } catch {
        credited = 0;
      }
      state.directImpressions += turn.lines.length;
      state.credited += credited;
    }
    if (turn.measure) {
      try {
        counted = await reportSponsorViews(
          origin,
          auth.key,
          turn.measure,
          (turn.formats ?? []).map((format) => ({ format, visible_ms: ms })),
          { cliVersion, surface: AD_SURFACE_TERMINAL, fetchImpl },
        );
      } catch {
        counted = 0;
      }
      state.viewsCounted += counted;
    }
    return { credited, counted };
  }

  function snapshot(auth, origin) {
    if (!auth?.key) {
      return {
        impressions: 0,
        directImpressions: 0,
        linesServed: 0,
        viewsCounted: 0,
        credited: 0,
        lastAd: null,
      };
    }
    const state = accountState(auth, origin);
    return {
      impressions: state.impressions,
      directImpressions: state.directImpressions,
      linesServed: state.linesServed,
      viewsCounted: state.viewsCounted,
      credited: state.credited,
      lastAd: state.lastAd ? { ...state.lastAd } : null,
    };
  }

  function reset() {
    accounts.clear();
    settingsCache.clear();
  }

  return { mode, prepareTurn, reportTurn, snapshot, reset };
}

export { redactAdContext };
