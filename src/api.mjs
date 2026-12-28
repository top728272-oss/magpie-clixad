import {
  AD_REPORT_TIMEOUT_MS,
  AD_SURFACE_NONE,
  AD_SURFACE_TERMINAL,
  AD_TIMEOUT_MS,
  ENDPOINTS,
  HANDOFF_TIMEOUT_MS,
  LOGIN_TIMEOUT_MS,
  SETTINGS_TTL_ERR_MS,
  SETTINGS_TTL_OK_MS,
  STREAK_TIMEOUT_MS,
  USAGE_TIMEOUT_MS,
} from "./constants.mjs";
import { fetchJson, fetchOptionalJson, gatewayHeaders } from "./http.mjs";
import { toNumber, trimSlash } from "./util.mjs";

function walletUrl(origin, premium) {
  return `${trimSlash(origin)}${ENDPOINTS.wallet}${premium ? "?premium=1" : ""}`;
}

export async function fetchWallet(
  origin,
  token,
  {
    premium = true,
    cliVersion = "",
    surface = AD_SURFACE_NONE,
    fetchImpl = globalThis.fetch,
    timeoutMs = USAGE_TIMEOUT_MS,
    signal,
  } = {},
) {
  const payload = await fetchJson(walletUrl(origin, premium), {
    headers: gatewayHeaders({ token, cliVersion, surface }),
    fetchImpl,
    timeoutMs,
    signal,
  });
  return payload && typeof payload === "object" ? payload : {};
}

export async function claimStreak(
  origin,
  token,
  {
    cliVersion = "",
    surface = AD_SURFACE_NONE,
    fetchImpl = globalThis.fetch,
    timeoutMs = STREAK_TIMEOUT_MS,
    signal,
  } = {},
) {
  const payload = await fetchJson(`${trimSlash(origin)}${ENDPOINTS.streak}`, {
    method: "POST",
    headers: gatewayHeaders({ token, cliVersion, json: true, surface }),
    body: "{}",
    fetchImpl,
    timeoutMs,
    signal,
  });
  return payload && typeof payload === "object" ? payload : {};
}

export async function createHandoff(
  origin,
  token,
  {
    cliVersion = "",
    surface = AD_SURFACE_NONE,
    fetchImpl = globalThis.fetch,
    timeoutMs = HANDOFF_TIMEOUT_MS,
    signal,
  } = {},
) {
  const payload = await fetchJson(`${trimSlash(origin)}${ENDPOINTS.handoff}`, {
    method: "POST",
    headers: gatewayHeaders({ token, cliVersion, json: true, surface }),
    body: "{}",
    fetchImpl,
    timeoutMs,
    signal,
  });
  return String(payload?.code ?? "").trim();
}

export async function fetchSettings(
  origin,
  token,
  {
    cliVersion = "",
    surface = AD_SURFACE_NONE,
    fetchImpl = globalThis.fetch,
    timeoutMs = 10_000,
    signal,
  } = {},
) {
  const payload = await fetchJson(`${trimSlash(origin)}${ENDPOINTS.settings}`, {
    headers: gatewayHeaders({ token, cliVersion, surface }),
    fetchImpl,
    timeoutMs,
    signal,
  });
  return payload && typeof payload === "object" ? payload : {};
}

export async function sponsorDirect(
  origin,
  token,
  {
    formats = [],
    cols = 120,
    context = "",
    conversation = "",
    gravity = true,
    cliVersion = "",
    surface = AD_SURFACE_TERMINAL,
    fetchImpl = globalThis.fetch,
    timeoutMs = AD_TIMEOUT_MS,
    signal,
  } = {},
) {
  const body = { formats, cols };
  if (context) {
    body.context = context;
    if (conversation) body.conversation = conversation;
  }
  const url = `${trimSlash(origin)}${ENDPOINTS.sponsorDirect}${gravity ? "?gravity=2" : ""}`;
  const res = await fetchOptionalJson(url, {
    method: "POST",
    headers: gatewayHeaders({ token, cliVersion, json: true, surface }),
    body: JSON.stringify(body),
    fetchImpl,
    timeoutMs,
    signal,
  });
  if (res.status === 404)
    return { supported: false, lines: [], failed: false, status: 404 };
  if (!res.ok || !res.json || typeof res.json !== "object") {
    return { supported: true, lines: [], failed: true, status: res.status };
  }
  return {
    supported: true,
    failed: false,
    status: res.status,
    payload: res.json,
  };
}

export async function reportDirectImpressions(
  origin,
  token,
  impressions,
  {
    cliVersion = "",
    surface = AD_SURFACE_TERMINAL,
    fetchImpl = globalThis.fetch,
    timeoutMs = AD_REPORT_TIMEOUT_MS,
    signal,
  } = {},
) {
  if (!Array.isArray(impressions) || impressions.length === 0) return 0;
  const res = await fetchOptionalJson(
    `${trimSlash(origin)}${ENDPOINTS.sponsorImpression}`,
    {
      method: "POST",
      headers: gatewayHeaders({ token, cliVersion, json: true, surface }),
      body: JSON.stringify({ impressions }),
      fetchImpl,
      timeoutMs,
      signal,
    },
  );
  if (!res.ok) return 0;
  return toNumber(res.json?.credited, 0);
}

export async function reportSponsorViews(
  origin,
  token,
  measure,
  places,
  {
    cliVersion = "",
    surface = AD_SURFACE_TERMINAL,
    fetchImpl = globalThis.fetch,
    timeoutMs = AD_REPORT_TIMEOUT_MS,
    signal,
  } = {},
) {
  if (!measure || !Array.isArray(places) || places.length === 0) return 0;
  const res = await fetchOptionalJson(
    `${trimSlash(origin)}${ENDPOINTS.sponsorViews}`,
    {
      method: "POST",
      headers: gatewayHeaders({ token, cliVersion, json: true, surface }),
      body: JSON.stringify({ measure, places }),
      fetchImpl,
      timeoutMs,
      signal,
    },
  );
  if (!res.ok) return 0;
  return toNumber(res.json?.counted, 0);
}

export async function networkImpression(
  origin,
  path,
  {
    cliVersion = "",
    fetchImpl = globalThis.fetch,
    timeoutMs = 3_000,
    signal,
  } = {},
) {
  const target = String(path ?? "");
  if (!/^\/gravity\/[\x21-\x7e]+$/.test(target)) return false;
  try {
    const res = await fetchImpl(`${trimSlash(origin)}${target}`, {
      method: "GET",
      headers: {
        "user-agent": "clixad-cli",
        ...gatewayHeaders({ cliVersion }),
      },
      redirect: "manual",
      signal: signal ?? AbortSignal.timeout(timeoutMs),
    });
    await res.text().catch(() => "");
    return res.ok;
  } catch {
    return false;
  }
}

export function createSettingsCache() {
  const entries = new Map();
  return {
    async get(
      origin,
      token,
      { cliVersion = "", fetchImpl = globalThis.fetch, now = Date.now } = {},
    ) {
      const key = `${trimSlash(origin)}|${token}`;
      const hit = entries.get(key);
      if (hit) {
        const ttl = hit.error ? SETTINGS_TTL_ERR_MS : SETTINGS_TTL_OK_MS;
        if (now() - hit.at < ttl) {
          if (hit.error) throw hit.error;
          return hit.value;
        }
      }
      try {
        const value = await fetchSettings(origin, token, {
          cliVersion,
          fetchImpl,
        });
        entries.set(key, { at: now(), value, error: null });
        return value;
      } catch (err) {
        entries.set(key, { at: now(), value: hit?.value ?? null, error: err });
        throw err;
      }
    },
    clear() {
      entries.clear();
    },
  };
}

export async function startDevice(
  origin,
  {
    cliVersion = "",
    fetchImpl = globalThis.fetch,
    timeoutMs = LOGIN_TIMEOUT_MS,
    signal,
  } = {},
) {
  const payload = await fetchJson(
    `${trimSlash(origin)}${ENDPOINTS.deviceStart}`,
    {
      method: "POST",
      headers: gatewayHeaders({ cliVersion, json: true }),
      body: "{}",
      fetchImpl,
      timeoutMs,
      signal,
    },
  );
  const data = payload && typeof payload === "object" ? payload : {};
  const session = String(data.session ?? "").trim();
  const userCode = String(data.user_code ?? "").trim();
  const verificationUri = String(data.verification_uri ?? "").trim();
  if (!session || !userCode || !verificationUri) {
    throw new Error(
      "Clixad device start response is missing session, user_code or verification_uri",
    );
  }
  return {
    session,
    userCode,
    verificationUri,
    interval: Math.max(toNumber(data.interval, 5), 1),
    expiresIn: Math.max(toNumber(data.expires_in, 900), 1),
  };
}

export async function pollDevice(
  origin,
  session,
  invite = "",
  {
    cliVersion = "",
    fetchImpl = globalThis.fetch,
    timeoutMs = LOGIN_TIMEOUT_MS,
    signal,
  } = {},
) {
  const body = { session };
  const code = String(invite ?? "").trim();
  if (code) body.invite = code;
  const payload = await fetchJson(
    `${trimSlash(origin)}${ENDPOINTS.devicePoll}`,
    {
      method: "POST",
      headers: gatewayHeaders({ cliVersion, json: true }),
      body: JSON.stringify(body),
      fetchImpl,
      timeoutMs,
      signal,
    },
  );
  return payload && typeof payload === "object" ? payload : {};
}
