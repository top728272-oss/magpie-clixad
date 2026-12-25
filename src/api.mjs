import {
  ENDPOINTS,
  HANDOFF_TIMEOUT_MS,
  LOGIN_TIMEOUT_MS,
  STREAK_TIMEOUT_MS,
  USAGE_TIMEOUT_MS,
} from "./constants.mjs";
import { fetchJson, gatewayHeaders } from "./http.mjs";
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
    fetchImpl = globalThis.fetch,
    timeoutMs = USAGE_TIMEOUT_MS,
    signal,
  } = {},
) {
  const payload = await fetchJson(walletUrl(origin, premium), {
    headers: gatewayHeaders({ token, cliVersion }),
    fetchImpl,
    timeoutMs,
    signal,
  });
  return payload && typeof payload === "object" ? payload : {};
}

export async function claimStreak(
  origin,
  token,
  { cliVersion = "", fetchImpl = globalThis.fetch, timeoutMs = STREAK_TIMEOUT_MS, signal } = {},
) {
  const payload = await fetchJson(`${trimSlash(origin)}${ENDPOINTS.streak}`, {
    method: "POST",
    headers: gatewayHeaders({ token, cliVersion, json: true }),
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
  { cliVersion = "", fetchImpl = globalThis.fetch, timeoutMs = HANDOFF_TIMEOUT_MS, signal } = {},
) {
  const payload = await fetchJson(`${trimSlash(origin)}${ENDPOINTS.handoff}`, {
    method: "POST",
    headers: gatewayHeaders({ token, cliVersion, json: true }),
    body: "{}",
    fetchImpl,
    timeoutMs,
    signal,
  });
  return String(payload?.code ?? "").trim();
}

export async function startDevice(
  origin,
  { cliVersion = "", fetchImpl = globalThis.fetch, timeoutMs = LOGIN_TIMEOUT_MS, signal } = {},
) {
  const payload = await fetchJson(`${trimSlash(origin)}${ENDPOINTS.deviceStart}`, {
    method: "POST",
    headers: gatewayHeaders({ cliVersion, json: true }),
    body: "{}",
    fetchImpl,
    timeoutMs,
    signal,
  });
  const data = payload && typeof payload === "object" ? payload : {};
  const session = String(data.session ?? "").trim();
  const userCode = String(data.user_code ?? "").trim();
  const verificationUri = String(data.verification_uri ?? "").trim();
  if (!session || !userCode || !verificationUri) {
    throw new Error("Clixad device start response is missing session, user_code or verification_uri");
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
  { cliVersion = "", fetchImpl = globalThis.fetch, timeoutMs = LOGIN_TIMEOUT_MS, signal } = {},
) {
  const body = { session };
  const code = String(invite ?? "").trim();
  if (code) body.invite = code;
  const payload = await fetchJson(`${trimSlash(origin)}${ENDPOINTS.devicePoll}`, {
    method: "POST",
    headers: gatewayHeaders({ cliVersion, json: true }),
    body: JSON.stringify(body),
    fetchImpl,
    timeoutMs,
    signal,
  });
  return payload && typeof payload === "object" ? payload : {};
}
