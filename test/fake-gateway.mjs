import { createServer } from "node:http";
import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const MODELS = JSON.parse(readFileSync(join(root, "models.json"), "utf8"));
const PACKS = JSON.parse(readFileSync(join(root, "packs.json"), "utf8"));

export const TOKENS = {
  locked: "tok_locked",
  unlocked: "tok_unlocked",
};

const ACCOUNTS = {
  [TOKENS.locked]: {
    alias: "locked",
    userId: "u-locked",
    email: "locked@example.com",
    login: "locked",
    wallet: {
      balance: 1000,
      free_tier: {
        daily_credits: 20000,
        credits_left: 12340,
        models: MODELS.free_models,
        turns_left: {
          "claude-haiku-5.5": 4,
          "deepseek-v4.1-flash": 3,
          "gemini-3.5-flash-lite": 1,
          "gemini-3.8-flash": 0,
        },
        recommended: "deepseek-v4.1-flash",
        with_ad: true,
        ad_needed: true,
        consent_needed: false,
      },
      premium: { unlocked: false, credits: 0 },
      spendable: { budget: 1000, premium: 0, budget_after_reset: 3000 },
      ledger: [{ reason: "usage", delta: -2625, balanceAfter: 1000 }],
      grant_per_ad: 40800,
      ads_today: 1,
      earned_usd_today: 0.4,
      max_reward_usd_per_day: 3,
      screenouts_today: 0,
      screenout_credits_today: 0,
    },
    streak: {
      credits: 500,
      day: 3,
      free_allowance: true,
      schedule: [100, 200, 500, 750, 1000, 1250, 1500],
      length: 7,
    },
  },
  [TOKENS.unlocked]: {
    alias: "unlocked",
    userId: "u-unlocked",
    email: "unlocked@example.com",
    login: "unlocked",
    wallet: {
      balance: 280000,
      free_tier: {
        daily_credits: 20000,
        credits_left: 5000,
        models: MODELS.free_models,
        turns_left: {
          "claude-haiku-5.5": 1,
          "deepseek-v4.1-flash": 1,
          "gemini-3.5-flash-lite": 0,
          "gemini-3.8-flash": 0,
        },
        recommended: "deepseek-v4.1-flash",
        with_ad: true,
        ad_needed: false,
        consent_needed: false,
      },
      premium: { unlocked: true, credits: 250000 },
      spendable: { budget: 30000, premium: 250000, budget_after_reset: 60000 },
      ledger: [{ reason: "purchase", delta: 280000, balanceAfter: 280000 }],
      grant_per_ad: 40800,
      ads_today: 0,
      earned_usd_today: 0,
      max_reward_usd_per_day: 3,
      screenouts_today: 0,
      screenout_credits_today: 0,
    },
    streak: {
      credits: 250,
      day: 2,
      free_allowance: false,
      schedule: [100, 250, 500, 750, 1000, 1250, 1500],
      length: 7,
    },
  },
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

function sendText(res, status, contentType, body) {
  res.writeHead(status, {
    "content-type": contentType,
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

function bearerOf(req) {
  const value = String(req.headers.authorization ?? "");
  return /^Bearer\s+/i.test(value) ? value.replace(/^Bearer\s+/i, "").trim() : "";
}

function aliasFor(token) {
  return ACCOUNTS[token]?.alias ?? "unknown";
}

export async function startFakeGateway() {
  const state = {
    allRequests: [],
    walletRequests: [],
    modelsRequests: 0,
    packsRequests: 0,
    startRequests: [],
    pollBodies: [],
    chatCalls: [],
    handoffRequests: [],
    streakRequests: [],
    headerViolations: [],
    sessions: new Map(),
    sessionSeq: 0,
    firstSession: "",
    claims: new Map(),
    edgeAttempts: 0,
    failModels: false,
    failWallet: false,
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const raw = await readBody(req);
    const contentType = String(req.headers["content-type"] ?? "");
    let bodyText = "";
    let body = null;
    if (raw.length > 0) {
      const decoded = /vnd\.clixad\.chat\+gzip/i.test(contentType)
        ? gunzipSync(raw)
        : raw;
      bodyText = decoded.toString("utf8");
      try {
        body = JSON.parse(bodyText);
      } catch {
        body = null;
      }
    }

    const token = bearerOf(req);
    state.allRequests.push({
      method: req.method,
      path: url.pathname + url.search,
      token: aliasFor(token),
    });

    const surface = String(req.headers["x-clixad-ad-surface"] ?? "");
    const client = String(req.headers["x-clixad-client"] ?? "");
    if (!/^cli\//.test(client)) {
      state.headerViolations.push({
        path: url.pathname,
        header: "x-clixad-client",
        value: client,
      });
    }
    if (token && surface !== "none") {
      state.headerViolations.push({
        path: url.pathname,
        header: "x-clixad-ad-surface",
        value: surface,
      });
    }
    if (url.pathname.startsWith("/v1/") && url.pathname !== "/v1/auth/device/start" && url.pathname !== "/v1/auth/device/poll" && surface && surface !== "none") {
      state.headerViolations.push({
        path: url.pathname,
        header: "x-clixad-ad-surface",
        value: surface,
      });
    }

    if (req.method === "GET" && url.pathname === "/v1/models") {
      state.modelsRequests += 1;
      if (state.failModels) return sendJson(res, 503, { error: "maintenance", message: "models down" });
      return sendJson(res, 200, MODELS);
    }
    if (req.method === "GET" && url.pathname === "/v1/billing/packs") {
      state.packsRequests += 1;
      return sendJson(res, 200, PACKS);
    }
    if (req.method === "POST" && url.pathname === "/v1/auth/device/start") {
      state.sessionSeq += 1;
      const session = `sess-${state.sessionSeq}`;
      if (!state.firstSession) state.firstSession = session;
      state.sessions.set(session, { polls: 0 });
      state.startRequests.push({ body: bodyText });
      return sendJson(res, 200, {
        session,
        user_code: "ABCD-EFGH",
        verification_uri: "https://github.com/login/device",
        interval: 1,
        expires_in: 60,
      });
    }
    if (req.method === "POST" && url.pathname === "/v1/auth/device/poll") {
      const session = String(body?.session ?? "");
      const entry = state.sessions.get(session);
      state.pollBodies.push(body ?? {});
      if (!entry) {
        return sendJson(res, 400, { error: "unknown_session" });
      }
      entry.polls += 1;
      if (body?.invite === "CLOSED") {
        return sendJson(res, 403, {
          error: "signup_closed",
          message: "Sign-ups are closed on this gateway",
          waitlist_url: "https://clixad.io/waitlist",
        });
      }
      if (session === state.firstSession && entry.polls === 1) {
        return sendJson(res, 200, { status: "pending", interval: 1 });
      }
      const account = body?.invite === "UNLOCKED" ? ACCOUNTS[TOKENS.unlocked] : ACCOUNTS[TOKENS.locked];
      return sendJson(res, 200, {
        status: "complete",
        token: account.alias === "unlocked" ? TOKENS.unlocked : TOKENS.locked,
        userId: account.userId,
        email: account.email,
        login: account.login,
        balance: account.wallet.balance,
        created: false,
        default_model: "deepseek-v4.1-flash",
      });
    }
    if (req.method === "GET" && url.pathname === "/v1/wallet") {
      state.walletRequests.push({ token: aliasFor(token), premium: url.searchParams.get("premium") });
      if (state.failWallet) return sendJson(res, 503, { error: "maintenance", message: "wallet down" });
      const account = ACCOUNTS[token];
      if (!account) return sendJson(res, 401, { error: "unauthorized" });
      return sendJson(res, 200, account.wallet);
    }
    if (req.method === "POST" && url.pathname === "/v1/auth/handoff") {
      const account = ACCOUNTS[token];
      state.handoffRequests.push({ token: aliasFor(token) });
      if (!account) return sendJson(res, 401, { error: "unauthorized" });
      return sendJson(res, 200, { code: `handoff-code-${token.slice(-4)}` });
    }
    if (req.method === "POST" && url.pathname === "/v1/streak/claim") {
      const account = ACCOUNTS[token];
      state.streakRequests.push({ token: aliasFor(token) });
      if (!account) return sendJson(res, 401, { error: "unauthorized" });
      const count = (state.claims.get(token) ?? 0) + 1;
      state.claims.set(token, count);
      const claimed = count === 1;
      const streak = account.streak;
      return sendJson(res, 200, {
        day: streak.day,
        credits: claimed ? streak.credits : 0,
        claimed,
        balance: account.wallet.balance + (claimed && !streak.free_allowance ? streak.credits : 0),
        schedule: streak.schedule,
        length: streak.length,
        free_allowance: streak.free_allowance,
      });
    }
    if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
      const account = ACCOUNTS[token];
      const call = {
        token: aliasFor(token),
        model: body?.model ?? "",
        stream: Boolean(body?.stream),
        contentType,
        headers: {
          authorization: token ? "Bearer <present>" : "",
          "x-clixad-client": client,
          "x-clixad-ad-surface": surface,
        },
        content: Array.isArray(body?.messages)
          ? String(body.messages[body.messages.length - 1]?.content ?? "")
          : "",
      };
      state.chatCalls.push(call);
      if (!account) return sendJson(res, 401, { error: "unauthorized" });
      const content = call.content;
      if (content.includes("html-401")) {
        return sendText(res, 401, "text/html", "<html><body>proxy sign in</body></html>");
      }
      if (content.includes("edge-403")) {
        state.edgeAttempts += 1;
        if (!/vnd\.clixad\.chat\+gzip/i.test(contentType)) {
          return sendText(res, 403, "text/html", "<html><body>Attention Required! | Cloudflare</body></html>");
        }
        return sendJson(res, 200, {
          id: "cmpl-edge",
          object: "chat.completion",
          model: call.model,
          choices: [{ index: 0, message: { role: "assistant", content: "pong" }, finish_reason: "stop" }],
          clixad: { credits_charged: 2625, balance: 974, free: false },
        });
      }
      if (content.includes("force-402")) {
        return sendJson(res, 402, {
          error: "premium_locked",
          message: "claude-sonnet-5.5 is a premium model. It runs on credits from offer-wall surveys or purchases.",
          model: "claude-sonnet-5.5",
          premium: {
            needed_credits: 5000,
            premium_credits: 0,
            unlock_usd: 3,
            grant_per_ad: 40800,
            free_models: [{ id: "claude-haiku-5.5", turns_left: 4 }],
          },
          spendable: { budget: 1000, premium: 0, budget_after_reset: 3000 },
          balance: 1000,
        });
      }
      if (content.includes("paywall")) {
        return sendJson(res, 402, {
          balance: 0,
          estimated_cost: 500,
          grant_per_ad: 40800,
          free_models: [{ id: "claude-haiku-5.5", turns_left: 3 }],
          cheapest_pack_usd: 3,
          own_survey: { credits: 1000, left_today: 1 },
          rewarded_ad: { credits: 500, left_today: 2 },
          free_note: "free turns need the Clixad terminal and the ad",
          ad_consent: { needed: false },
        });
      }
      if (content.includes("force-429")) {
        return sendJson(res, 429, {
          error: "paid_user_limit_reached",
          message: "Spending limit reached for this account",
          spendable: account.wallet.spendable,
          balance: account.wallet.balance,
        });
      }
      if (content.includes("force-503")) {
        return sendJson(res, 503, { error: "maintenance", message: "Clixad is under maintenance" });
      }
      if (body?.stream) {
        const chunks = [
          {
            id: "cmpl-1",
            object: "chat.completion.chunk",
            model: call.model,
            choices: [{ index: 0, delta: { role: "assistant", content: "pong" } }],
            clixad: {
              credits_charged: 2625,
              balance: account.wallet.balance - 2625,
              free: false,
              credits_waived: 0,
              free_credits_left: account.wallet.free_tier.credits_left,
              spendable: account.wallet.spendable,
            },
          },
          {
            id: "cmpl-1",
            object: "chat.completion.chunk",
            model: call.model,
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          },
        ];
        const text = `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`;
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
        });
        res.end(text);
        return;
      }
      return sendJson(res, 200, {
        id: "cmpl-1",
        object: "chat.completion",
        model: call.model,
        choices: [{ index: 0, message: { role: "assistant", content: "pong" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 },
        clixad: {
          credits_charged: 2625,
          balance: account.wallet.balance - 2625,
          free: false,
          spendable: account.wallet.spendable,
        },
      });
    }
    return sendJson(res, 404, { error: "not_found", message: `no route ${req.method} ${url.pathname}` });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const origin = `http://127.0.0.1:${address.port}`;

  return {
    origin,
    state,
    aliasFor,
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
