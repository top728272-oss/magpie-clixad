import {
  AD_SURFACE,
  CLIENT_FALLBACK_VERSION,
  HEADER_AD_SURFACE,
  HEADER_CLIENT,
  MAX_JSON_BYTES,
} from "./constants.mjs";
import { parseErrorBody, parseJsonText } from "./util.mjs";

export class HttpError extends Error {
  constructor({ op, status, body = "", contentType = "", data = null }) {
    const info = parseErrorBody(body);
    super(
      `${op || "request"} -> HTTP ${status}${info.message ? `: ${info.message}` : ""}`,
    );
    this.name = "HttpError";
    this.op = op;
    this.status = status;
    this.body = body;
    this.contentType = contentType;
    this.code = info.code;
    this.upstream = info;
    this.data = data;
  }
}

export function clientTag(cliVersion = "") {
  const value = String(cliVersion ?? "").trim() || CLIENT_FALLBACK_VERSION;
  return `cli/${value.replace(/^cli\//i, "")}`;
}

export function gatewayHeaders({
  token = "",
  cliVersion = "",
  json = false,
  surface = AD_SURFACE,
} = {}) {
  const headers = {
    Accept: "application/json",
    [HEADER_CLIENT]: clientTag(cliVersion),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
    headers[HEADER_AD_SURFACE] = surface;
  }
  if (json) headers["Content-Type"] = "application/json";
  return headers;
}

export async function fetchJson(
  url,
  {
    method = "GET",
    headers = {},
    body,
    fetchImpl = globalThis.fetch,
    timeoutMs = 15_000,
    signal,
  } = {},
) {
  const finalHeaders = { Accept: "application/json", ...headers };
  const init = { method, headers: finalHeaders, redirect: "error" };
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    if (!finalHeaders["Content-Type"] && !finalHeaders["content-type"]) {
      finalHeaders["Content-Type"] = "application/json";
    }
  }
  init.signal = signal ?? AbortSignal.timeout(timeoutMs);

  const res = await fetchImpl(url, init);
  const text = await res.text();
  const parsed = text.trim() ? parseJsonText(text) : { ok: true, value: null };
  if (!res.ok) {
    throw new HttpError({
      op: `${method} ${url}`,
      status: res.status,
      body: text.slice(0, MAX_JSON_BYTES),
      contentType: res.headers.get("content-type") ?? "",
      data: parsed.ok ? parsed.value : null,
    });
  }
  if (!text.trim()) return null;
  if (!parsed.ok)
    throw new Error(`invalid JSON from ${url}: ${text.slice(0, 120)}`);
  return parsed.value;
}

export async function fetchOptionalJson(
  url,
  {
    method = "GET",
    headers = {},
    body,
    fetchImpl = globalThis.fetch,
    timeoutMs = 10_000,
    signal,
    redirect = "error",
  } = {},
) {
  const finalHeaders = { Accept: "application/json", ...headers };
  const init = { method, headers: finalHeaders, redirect };
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    if (!finalHeaders["Content-Type"] && !finalHeaders["content-type"]) {
      finalHeaders["Content-Type"] = "application/json";
    }
  }
  init.signal = signal ?? AbortSignal.timeout(timeoutMs);
  const res = await fetchImpl(url, init);
  const text = await res.text();
  const parsed = text.trim() ? parseJsonText(text) : { ok: true, value: null };
  return {
    status: res.status,
    ok: res.ok,
    headers: res.headers,
    text,
    json: parsed.ok ? parsed.value : null,
  };
}
