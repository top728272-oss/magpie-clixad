import { DEVICE_UNAVAILABLE_LIMIT_MS } from "./constants.mjs";
import { createHandoff, fetchWallet, pollDevice, startDevice } from "./api.mjs";
import { readCliConfig, resolveCliConfigPath } from "./cli-config.mjs";
import { resolveLang, t } from "./i18n.mjs";
import { resolveOptions, resolveGateway } from "./options.mjs";
import { describeError, normalizeGateway, sleep, toNumber, tokenFingerprint } from "./util.mjs";

export function pickToken(inputs) {
  for (const name of ["key", "apiKey", "api_key", "token", "secret"]) {
    const value = inputs?.[name];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export async function verifyToken(origin, token, { fetchImpl = globalThis.fetch, lang = "en", timeoutMs } = {}) {
  try {
    await fetchWallet(origin, token, { premium: false, fetchImpl, timeoutMs });
    return { ok: true };
  } catch (err) {
    return { ok: false, status: toNumber(err?.status, 0), error: describeError(err, { lang, gateway: origin }) };
  }
}

function oauthMethod({ origin, lang, fetchImpl, deps }) {
  const now = deps.now ?? (() => Date.now());
  const sleepImpl = deps.sleep ?? sleep;
  const cliVersion = deps.cliVersion ?? "";

  return {
    type: "oauth",
    label: t(lang, "loginOauth"),
    prompts: [
      {
        type: "text",
        key: "invite",
        message: t(lang, "promptInvite"),
        placeholder: t(lang, "placeholderInvite"),
      },
    ],
    async authorize(inputs = {}, { signal } = {}) {
      let start;
      try {
        start = await startDevice(origin, { cliVersion, fetchImpl, signal });
      } catch (err) {
        if (toNumber(err?.status, 0) === 501) {
          return { type: "failed", error: t(lang, "errDeviceNotConfigured") };
        }
        return { type: "failed", error: describeError(err, { lang }) };
      }
      const invite = String(inputs?.invite ?? "").trim();
      return {
        url: start.verificationUri,
        instructions: t(lang, "oauthInstructions", { code: start.userCode }),
        method: "auto",
        async callback(_code, { signal: callbackSignal } = {}) {
          const activeSignal = callbackSignal ?? signal;
          const deadline = now() + start.expiresIn * 1000;
          let interval = Math.max(start.interval, 1);
          let unavailableSince = 0;
          try {
            while (now() < deadline) {
              await sleepImpl(interval * 1000, activeSignal);
              let poll;
              try {
                poll = await pollDevice(origin, start.session, invite, {
                  cliVersion,
                  fetchImpl,
                  signal: activeSignal,
                });
              } catch (err) {
                if (toNumber(err?.status, 0) > 0) {
                  if (err?.code === "unknown_session") {
                    return { type: "failed", error: t(lang, "errUnknownSession") };
                  }
                  if (err?.code === "login_unavailable") {
                    return { type: "failed", error: t(lang, "errLoginUnavailable") };
                  }
                  if (toNumber(err?.status, 0) === 403 || err?.code === "signup_closed") {
                    return { type: "failed", error: describeError(err, { lang }) };
                  }
                }
                if (activeSignal?.aborted) {
                  return { type: "failed", error: t(lang, "errCancelled") };
                }
                if (!unavailableSince) unavailableSince = now();
                if (now() - unavailableSince >= DEVICE_UNAVAILABLE_LIMIT_MS) {
                  return { type: "failed", error: t(lang, "errDeviceUnavailable") };
                }
                continue;
              }
              unavailableSince = 0;
              const status = String(poll?.status ?? "").trim();
              if (status === "pending") {
                const next = toNumber(poll?.interval, 0);
                if (next >= 1) interval = next;
                continue;
              }
              if (status === "complete") {
                const token = String(poll.token ?? "").trim();
                if (!token) return { type: "failed", error: t(lang, "errKeyMissing") };
                const email = String(poll.email ?? "").trim();
                const login = String(poll.login ?? "").trim();
                const userId = String(poll.userId ?? poll.user_id ?? "").trim();
                return {
                  type: "success",
                  key: token,
                  accountId: email || login || userId || `clixad:${tokenFingerprint(token)}`,
                  metadata: {
                    gatewayUrl: origin,
                    userId,
                    login,
                    email,
                    defaultModel: String(poll.default_model ?? poll.defaultModel ?? "").trim(),
                    source: "oauth",
                  },
                };
              }
              if (status === "closed") {
                const message = String(poll.message ?? "").trim() || "Sign-ups are closed right now";
                const waitlist = String(poll.waitlist_url ?? poll.waitlistUrl ?? "").trim();
                return {
                  type: "failed",
                  error: t(lang, "errSignupClosed", {
                    message,
                    waitlist: waitlist ? t(lang, "errWaitlist", { url: waitlist }) : "",
                  }),
                };
              }
              const reason = String(poll?.message ?? poll?.error ?? "").trim();
              return { type: "failed", error: reason || t(lang, "errDeviceUnavailable") };
            }
            return { type: "failed", error: t(lang, "errDeviceExpired") };
          } catch (err) {
            if (err?.name === "AbortError" || activeSignal?.aborted) {
              return { type: "failed", error: t(lang, "errCancelled") };
            }
            return { type: "failed", error: describeError(err, { lang }) };
          }
        },
      };
    },
  };
}

function pasteMethod({ origin, lang, fetchImpl, deps }) {
  const cliVersion = deps.cliVersion ?? "";
  return {
    type: "api",
    label: t(lang, "loginPaste"),
    placeholder: "adg_...",
    prompts: [{ type: "password", key: "key", message: t(lang, "promptToken") }],
    async authorize(inputs = {}) {
      const token = pickToken(inputs);
      if (!token) return { type: "failed", error: t(lang, "errKeyMissing") };
      const checked = await verifyToken(origin, token, { fetchImpl, lang, timeoutMs: deps.timeoutMs });
      if (!checked.ok) return { type: "failed", error: checked.error };
      return {
        type: "success",
        key: token,
        accountId: `clixad:${tokenFingerprint(token)}`,
        metadata: { gatewayUrl: origin, source: "paste" },
      };
    },
  };
}

function cliMethod({ origin, lang, fetchImpl, options, deps }) {
  const cliVersion = deps.cliVersion ?? "";
  return {
    type: "api",
    label: t(lang, "loginCli"),
    placeholder: "~/.clixad/config.json",
    async authorize() {
      const path = resolveCliConfigPath({ cliConfigPath: options.cliConfigPath, home: deps.home });
      const read = readCliConfig(path);
      if (!read.ok) {
        if (read.reason === "invalid") {
          return { type: "failed", error: t(lang, "errCliConfigBad", { path, reason: read.reason }) };
        }
        if (read.reason === "no-token") {
          return { type: "failed", error: t(lang, "errCliNoToken", { path }) };
        }
        return { type: "failed", error: t(lang, "errCliConfigMissing", { path }) };
      }
      const config = read.config;
      if (!config.tokenGateway) {
        return { type: "failed", error: t(lang, "errCliNoGateway") };
      }
      if (config.tokenGateway !== origin) {
        return {
          type: "failed",
          error: t(lang, "errGatewayMismatch", { actual: config.tokenGateway, expected: origin }),
        };
      }
      const checked = await verifyToken(origin, config.token, { fetchImpl, lang, timeoutMs: deps.timeoutMs });
      if (!checked.ok) return { type: "failed", error: checked.error };
      return {
        type: "success",
        key: config.token,
        accountId: config.email || config.login || config.userId || `clixad:${tokenFingerprint(config.token)}`,
        metadata: {
          gatewayUrl: origin,
          email: config.email,
          login: config.login,
          userId: config.userId,
          defaultModel: config.model,
          source: "cli",
        },
      };
    },
  };
}

export function createMethods({ options = {}, deps = {} } = {}) {
  const opts = resolveOptions({}, options);
  const lang = resolveLang(opts);
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const origin = normalizeGateway(resolveGateway(null, opts));
  return [
    oauthMethod({ origin, lang, fetchImpl, deps }),
    pasteMethod({ origin, lang, fetchImpl, deps }),
    cliMethod({ origin, lang, fetchImpl, options: opts, deps }),
  ];
}

export { createHandoff };
