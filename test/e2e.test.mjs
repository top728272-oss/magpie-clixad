import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { ClixadPlugin, _internal } from "../index.mjs";
import { startFakeGateway, TOKENS } from "./fake-gateway.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function nextUtcMidnightIso(now = Date.now()) {
  const d = new Date(now);
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1),
  ).toISOString();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs = 3000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true;
    await sleep(20);
  }
  return false;
}

test(
  "fake gateway e2e: device login, tier gating, ad layer, credits, loader, usage, check-in and actions",
  { timeout: 90_000 },
  async () => {
    const gateway = await startFakeGateway();
    const tempDir = mkdtempSync(join(tmpdir(), "magpie-clixad-e2e-"));
    const cliConfigPath = join(tempDir, "config.json");
    const checks = [];
    const logs = [];

    const check = async (name, fn) => {
      try {
        const detail = await fn();
        checks.push({ name, ok: true, detail: detail ?? "" });
      } catch (err) {
        checks.push({ name, ok: false, detail: String(err?.message ?? err) });
      }
    };

    try {
      const hooks = await ClixadPlugin(
        {
          magpie: { cardActions: true },
          client: {
            app: {
              log: async (event) => {
                logs.push(String(event?.body?.message ?? ""));
              },
            },
          },
        },
        {
          lang: "en",
          gatewayUrl: gateway.origin,
          dashboardUrl: "https://app.clixad.io",
          cliConfigPath,
        },
      );

      let unlockedAuth = null;
      let lockedAuth = null;

      await check("config fallback lists all 15 models", async () => {
        const cfg = {};
        await hooks.config(cfg);
        const provider = cfg.provider.clixad;
        assert.equal(provider.name, "Clixad");
        assert.equal(provider.npm, "@ai-sdk/openai-compatible");
        assert.equal(provider.api, `${gateway.origin}/v1`);
        assert.equal(Object.keys(provider.models).length, 15);
        assert.match(hooks.auth.icon, /^data:image\/svg\+xml;base64,/);
        assert.equal(hooks.auth.refresh, undefined);
        return "15 models, openai-compatible, svg icon";
      });

      await check(
        "device flow signs in and sends the invite only in the poll body",
        async () => {
          const method = hooks.auth.methods[0];
          assert.equal(method.type, "oauth");
          assert.match(method.label, /credits/i);
          const flow = await method.authorize({ invite: "UNLOCKED" }, {});
          assert.equal(flow.url, "https://github.com/login/device");
          assert.match(flow.instructions, /ABCD-EFGH/);
          assert.match(flow.instructions, /credits/i);
          const result = await flow.callback(undefined, {});
          assert.equal(result.type, "success", result.error);
          assert.equal(result.key, TOKENS.unlocked);
          assert.equal(result.accountId, "unlocked@example.com");
          assert.equal(result.metadata.gatewayUrl, gateway.origin);
          unlockedAuth = {
            type: "api",
            key: result.key,
            accountId: result.accountId,
            metadata: result.metadata,
          };
          assert.equal(gateway.state.startRequests.length, 1);
          assert.equal(
            gateway.state.startRequests[0].body.includes("invite"),
            false,
          );
          assert.equal(gateway.state.pollBodies[0].invite, "UNLOCKED");
          return "unlocked account, pending then complete, invite in poll";
        },
      );

      await check(
        "device flow surfaces signup_closed with the waitlist",
        async () => {
          const flow = await hooks.auth.methods[0].authorize(
            { invite: "CLOSED" },
            {},
          );
          const result = await flow.callback(undefined, {});
          assert.equal(result.type, "failed");
          assert.match(result.error, /Sign-ups are closed/);
          assert.match(result.error, /https:\/\/clixad\.io\/waitlist/);
          return result.error;
        },
      );

      await check("device flow signs in the locked account", async () => {
        const flow = await hooks.auth.methods[0].authorize({}, {});
        const result = await flow.callback(undefined, {});
        assert.equal(result.type, "success", result.error);
        assert.equal(result.key, TOKENS.locked);
        assert.equal(result.accountId, "locked@example.com");
        lockedAuth = {
          type: "api",
          key: result.key,
          accountId: result.accountId,
          metadata: result.metadata,
        };
        const polls = gateway.state.pollBodies.filter((body) => !body.invite);
        assert.ok(polls.length >= 1);
        return "locked account";
      });

      await check(
        "premium account lists all 15 models with ad-funded free tags",
        async () => {
          const models = await hooks.provider.models(
            { models: {} },
            { auth: unlockedAuth },
          );
          const ids = Object.keys(models);
          assert.equal(ids.length, 15);
          assert.equal(models["gpt-6-sol"].tag, "premium credits");
          assert.equal(models["deepseek-v4.1-flash"].tag, "free today");
          assert.equal(models["deepseek-v4.1-flash"].free, undefined);
          assert.equal(models["deepseek-v4.1-flash"].limit.context, 1048576);
          assert.equal(models["deepseek-v4.1-flash"].tool_call, true);
          assert.deepEqual(models["deepseek-v4.1-flash"].modalities, {
            input: ["text", "image"],
          });
          assert.equal(
            models["deepseek-v4.1-flash"].provider.npm,
            "@ai-sdk/openai-compatible",
          );
          assert.match(
            models["deepseek-v4.1-flash"].description,
            /Ad-funded daily free pool/,
          );
          assert.match(
            models["deepseek-v4.1-flash"].description,
            /about 1 turns left today/,
          );
          assert.equal(models["claude-haiku-5.5"].tag, "free today");
          assert.equal(models["gemini-3.8-flash"].tag, "free used up");
          assert.match(models["gemini-3.8-flash"].description, /used up today/);
          assert.equal(models["gpt-5-nano"].tag, "uses credits");
          assert.match(models["gpt-5-nano"].description, /Uses Clixad credits/);
          assert.match(models["gpt-6-sol"].description, /Premium model/);
          const freeIds = [
            "claude-haiku-5.5",
            "deepseek-v4.1-flash",
            "gemini-3.5-flash-lite",
            "gemini-3.8-flash",
          ];
          for (const [id, model] of Object.entries(models)) {
            if (freeIds.includes(id)) {
              assert.match(
                model.description,
                /Ad-funded daily free pool|used up today/,
                id,
              );
            } else {
              assert.match(model.description, /Uses Clixad credits/, id);
            }
          }
          assert.ok(
            Math.abs(models["gpt-5-nano"].cost.input - 0.080357142857) < 1e-6,
          );
          assert.ok(
            Math.abs(models["gpt-5-nano"].cost.output - 0.642857142857) < 1e-6,
          );
          assert.deepEqual(Object.keys(models["gpt-5-nano"].variants), [
            "minimal",
            "low",
            "medium",
            "high",
          ]);
          assert.equal(models["gpt-5-nano"].options.reasoningEffort, "medium");
          assert.equal(models["gpt-5-nano"].reasoning, true);
          assert.equal(models["kimi-k2.7-code"].reasoning, false);
          assert.equal(models["kimi-k2.7-code"].variants, undefined);
          assert.equal(models["kimi-k2.5"].reasoning, true);
          assert.deepEqual(Object.keys(models["kimi-k2.5"].variants), ["off"]);
          return "15 models, free-today tags, ad-funded descriptions, reasoning variants, cost";
        },
      );

      await check("locked account gates out all 7 premium models", async () => {
        const models = await hooks.provider.models(
          { models: {} },
          { auth: lockedAuth },
        );
        const ids = Object.keys(models);
        assert.equal(ids.length, 8);
        for (const premium of [
          "kimi-k2.7-code",
          "gemini-4-hydrogen",
          "claude-sonnet-5.5",
          "gpt-6-sol",
          "kimi-k3",
          "claude-opus-5.5",
          "claude-fable-5.2",
        ]) {
          assert.equal(models[premium], undefined, premium);
        }
        assert.ok(ids.includes("gemini-3.8-flash"));
        assert.ok(ids.includes("kimi-k2.5"));
        assert.equal(models["deepseek-v4.1-flash"].tag, "free today");
        assert.equal(models["gemini-3.8-flash"].tag, "free used up");
        assert.equal(models["gpt-5-nano"].tag, "uses credits");
        return "8 budget models exposed, 7 premium hidden, free tags follow turns_left";
      });

      await check(
        "wallet outage keeps premium models gated instead of leaking the full list",
        async () => {
          const outageHooks = await ClixadPlugin(
            {},
            { lang: "en", gatewayUrl: gateway.origin },
          );
          gateway.state.failWallet = true;
          try {
            const models = await outageHooks.provider.models(
              { models: {} },
              { auth: lockedAuth },
            );
            const ids = Object.keys(models);
            assert.equal(ids.length, 8);
            assert.equal(models["gpt-6-sol"], undefined);
            assert.equal(models["deepseek-v4.1-flash"].tag, "uses credits");
            assert.equal(models[Symbol.for("magpie.fellBack")], undefined);
          } finally {
            gateway.state.failWallet = false;
          }
          return "503 wallet still returns 8 budget-only models, no fellBack marker";
        },
      );

      await check(
        "catalog outage uses the account-gated snapshot",
        async () => {
          gateway.state.failModels = true;
          try {
            const lockedModels = await hooks.provider.models(
              { models: {} },
              { auth: lockedAuth },
            );
            assert.equal(Object.keys(lockedModels).length, 8);
            assert.equal(lockedModels["gpt-6-sol"], undefined);
            assert.equal(
              lockedModels[Symbol.for("magpie.fellBack")],
              undefined,
            );
            const unlockedModels = await hooks.provider.models(
              { models: {} },
              { auth: unlockedAuth },
            );
            assert.equal(Object.keys(unlockedModels).length, 15);
            assert.equal(
              unlockedModels[Symbol.for("magpie.fellBack")],
              undefined,
            );
          } finally {
            gateway.state.failModels = false;
          }
          return "503 catalog serves the gated 2026-12-25 snapshot for both tiers";
        },
      );

      await check(
        "wallet 401 marks the account as needing a new sign-in",
        async () => {
          const badHooks = await ClixadPlugin(
            {},
            { lang: "en", gatewayUrl: gateway.origin },
          );
          const badAuth = {
            type: "api",
            key: "tok_bad",
            metadata: { gatewayUrl: gateway.origin },
          };
          await assert.rejects(
            () => badHooks.provider.models({ models: {} }, { auth: badAuth }),
            (err) => err?.signIn === "expired",
          );
          return "signIn expired thrown from provider.models";
        },
      );

      const loaderUnlocked = await hooks.auth.loader(async () => unlockedAuth);
      const loaderLocked = await hooks.auth.loader(async () => lockedAuth);
      const getUnlocked = async () => unlockedAuth;
      const getLocked = async () => lockedAuth;

      await check(
        "loader sends the bearer, client tag and ad-surface terminal when consent is on",
        async () => {
          assert.equal(loaderUnlocked.baseURL, `${gateway.origin}/v1`);
          const before = gateway.state.chatCalls.length;
          const sponsorBefore = gateway.state.sponsorRequests.length;
          const res = await loaderUnlocked.fetch(
            `${loaderUnlocked.baseURL}/chat/completions`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                model: "gpt-6-sol",
                messages: [{ role: "user", content: "ping" }],
                stream: false,
              }),
            },
          );
          assert.equal(res.status, 200);
          const json = await res.json();
          assert.equal(json.choices[0].message.content, "pong");
          assert.equal(json.clixad.free, false);
          assert.equal(json.clixad.credits_charged, 2625);
          assert.equal(gateway.state.chatCalls.length, before + 1);
          const call = gateway.state.chatCalls[before];
          assert.equal(call.token, "unlocked");
          assert.equal(call.model, "gpt-6-sol");
          assert.equal(call.headers["x-clixad-ad-surface"], "terminal");
          assert.match(
            call.headers["x-clixad-client"],
            /^cli\/0\.0\.1-beta\.59$/,
          );
          assert.equal(gateway.state.sponsorRequests.length, sponsorBefore + 1);
          return "premium call allowed, terminal surface, sponsor direct asked";
        },
      );

      await check(
        "loader streams SSE chat from the free pool and keeps the stream unchanged",
        async () => {
          const res = await loaderLocked.fetch(
            `${loaderLocked.baseURL}/chat/completions`,
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                accept: "text/event-stream",
              },
              body: JSON.stringify({
                model: "deepseek-v4.1-flash",
                messages: [{ role: "user", content: "ping" }],
                stream: true,
              }),
            },
          );
          assert.equal(res.status, 200);
          assert.match(res.headers.get("content-type") ?? "", /event-stream/);
          const text = await res.text();
          assert.match(text, /"free":true/);
          assert.match(text, /"credits_charged":0/);
          assert.match(text, /"credits_waived":2/);
          assert.match(text, /data: \[DONE\]/);
          const call = gateway.state.chatCalls.at(-1);
          assert.equal(call.headers["x-clixad-ad-surface"], "terminal");
          return "SSE passthrough with free-turn metadata";
        },
      );

      await check(
        "loader blocks a gated premium model before it reaches the gateway",
        async () => {
          const before = gateway.state.chatCalls.length;
          const res = await loaderLocked.fetch(
            `${loaderLocked.baseURL}/chat/completions`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                model: "claude-sonnet-5.5",
                messages: [{ role: "user", content: "ping" }],
                stream: false,
              }),
            },
          );
          assert.equal(res.status, 403);
          const json = await res.json();
          assert.equal(json.error.type, "premium_locked");
          assert.equal(json.error.code, "premium_locked");
          assert.match(json.error.message, /premium/i);
          assert.match(json.error.message, /\$3/);
          assert.equal(gateway.state.chatCalls.length, before);
          return "HTTP 403 OpenAI-shaped premium_locked, no upstream call";
        },
      );

      await check(
        "loader retries a non-JSON edge 403 once with a gzipped body",
        async () => {
          const before = gateway.state.chatCalls.length;
          const res = await loaderLocked.fetch(
            `${loaderLocked.baseURL}/chat/completions`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                model: "deepseek-v4.1-flash",
                messages: [{ role: "user", content: "edge-403" }],
                stream: false,
              }),
            },
          );
          assert.equal(res.status, 200);
          const json = await res.json();
          assert.equal(json.choices[0].message.content, "pong");
          assert.equal(gateway.state.chatCalls.length, before + 2);
          assert.equal(
            gateway.state.chatCalls[before].contentType,
            "application/json",
          );
          assert.equal(
            gateway.state.chatCalls[before + 1].contentType,
            "application/vnd.clixad.chat+gzip",
          );
          return "two attempts: plain JSON then gzip";
        },
      );

      await check(
        "loader normalizes 402, 429 and 503 errors into OpenAI-shaped errors",
        async () => {
          const call = (content, model = "deepseek-v4.1-flash") =>
            loaderLocked.fetch(`${loaderLocked.baseURL}/chat/completions`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                model,
                messages: [{ role: "user", content }],
                stream: false,
              }),
            });
          const locked = await call("force-402");
          assert.equal(locked.status, 402);
          const lockedJson = await locked.json();
          assert.equal(lockedJson.error.type, "premium_locked");
          assert.match(lockedJson.error.message, /premium model/);
          assert.ok(lockedJson.premium);

          const paywall = await call("paywall");
          assert.equal(paywall.status, 402);
          const paywallJson = await paywall.json();
          assert.equal(paywallJson.error.type, "paywall");
          assert.equal(paywallJson.error.code, "insufficient_credits");
          assert.match(
            paywallJson.error.message,
            /Clixad credits are not enough/,
          );
          assert.match(
            paywallJson.error.message,
            /Free daily turns apply to free models while ads are on/,
          );

          const limited = await call("force-429");
          assert.equal(limited.status, 429);
          const limitedJson = await limited.json();
          assert.equal(limitedJson.error.type, "paid_user_limit_reached");
          assert.equal(
            limitedJson.error.message,
            "Spending limit reached for this account",
          );

          const maintenance = await call("force-503");
          assert.equal(maintenance.status, 503);
          const maintenanceJson = await maintenance.json();
          assert.equal(maintenanceJson.error.type, "maintenance");
          assert.equal(
            maintenanceJson.error.message,
            "Clixad is under maintenance",
          );
          return "402 premium/paywall, 429 limit, 503 maintenance";
        },
      );

      await check(
        "loader marks a JSON 401 as expired and an HTML 401 as kept",
        async () => {
          const badAuth = {
            type: "api",
            key: "tok_bad",
            metadata: { gatewayUrl: gateway.origin },
          };
          const loaderBad = await hooks.auth.loader(async () => badAuth);
          const expired = await loaderBad.fetch(
            `${loaderBad.baseURL}/chat/completions`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                model: "gpt-5-nano",
                messages: [{ role: "user", content: "ping" }],
                stream: false,
              }),
            },
          );
          assert.equal(expired.status, 401);
          assert.equal(expired.headers.get("x-magpie-sign-in"), "expired");
          const expiredJson = await expired.json();
          assert.equal(expiredJson.error.type, "unauthorized");

          const html = await loaderLocked.fetch(
            `${loaderLocked.baseURL}/chat/completions`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                model: "gpt-5-nano",
                messages: [{ role: "user", content: "html-401" }],
                stream: false,
              }),
            },
          );
          assert.equal(html.status, 401);
          assert.equal(html.headers.get("x-magpie-sign-in"), "kept");
          assert.match(await html.text(), /proxy sign in/);
          return "JSON 401 expired, HTML 401 kept";
        },
      );

      const freshAuth = {
        type: "api",
        key: TOKENS.fresh,
        accountId: "fresh@example.com",
        metadata: { gatewayUrl: gateway.origin, email: "fresh@example.com" },
      };
      const getFresh = async () => freshAuth;
      const loaderFresh = await hooks.auth.loader(getFresh);

      await check(
        "chat.headers forwards the session id as the Clixad conversation header",
        async () => {
          const clixad = { headers: {} };
          await hooks["chat.headers"](
            { model: { providerID: "clixad" }, sessionID: "sess-ad-1" },
            clixad,
          );
          assert.equal(clixad.headers["x-clixad-conversation"], "sess-ad-1");
          const unlabeled = { headers: {} };
          await hooks["chat.headers"]({ sessionID: "sess-any" }, unlabeled);
          assert.equal(unlabeled.headers["x-clixad-conversation"], "sess-any");
          const missing = { headers: {} };
          await hooks["chat.headers"](
            { model: { providerID: "clixad" } },
            missing,
          );
          assert.equal(missing.headers["x-clixad-conversation"], undefined);
          const other = { headers: {} };
          await hooks["chat.headers"](
            { model: { providerID: "other" }, sessionID: "sess-x" },
            other,
          );
          assert.equal(other.headers["x-clixad-conversation"], undefined);
          return "session header set for clixad and unlabeled requests, skipped for other providers";
        },
      );

      await check(
        "ad layer draws a sponsored card, fires the pixel and reports impressions and views",
        async () => {
          gateway.state.impressionCredited = 2;
          gateway.state.viewCounted = 1;
          const sponsorBefore = gateway.state.sponsorRequests.length;
          const gravityBefore = gateway.state.gravityHits.length;
          const impressionBefore = gateway.state.impressionRequests.length;
          const viewBefore = gateway.state.viewRequests.length;
          const res = await loaderFresh.fetch(
            `${loaderFresh.baseURL}/chat/completions`,
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-clixad-conversation": "sess-ad-1",
              },
              body: JSON.stringify({
                model: "deepseek-v4.1-flash",
                messages: [
                  {
                    role: "user",
                    content:
                      "Deploy alice@example.com with sk-abcdefghijklmnop please",
                  },
                ],
                stream: false,
              }),
            },
          );
          assert.equal(res.status, 200);
          const json = await res.json();
          assert.equal(json.choices[0].message.content, "pong");
          assert.equal(json.clixad.free, true);
          assert.equal(json.clixad.credits_charged, 0);
          const call = gateway.state.chatCalls.at(-1);
          assert.equal(call.headers["x-clixad-ad-surface"], "terminal");
          assert.equal(call.conversationHeader, "");
          assert.ok(
            await waitFor(
              () =>
                gateway.state.impressionRequests.length > impressionBefore &&
                gateway.state.viewRequests.length > viewBefore,
            ),
          );
          assert.equal(gateway.state.sponsorRequests.length, sponsorBefore + 1);
          const sponsor = gateway.state.sponsorRequests.at(-1);
          assert.equal(sponsor.token, "fresh");
          assert.equal(sponsor.query, "?gravity=2");
          assert.equal(sponsor.surface, "terminal");
          assert.deepEqual(sponsor.body.formats, [
            "top_bar",
            "sidebar_card",
            "status_bar",
          ]);
          assert.equal(sponsor.body.cols, 120);
          assert.equal(sponsor.body.conversation, "sess-ad-1");
          assert.match(sponsor.body.context, /\[email\]/);
          assert.match(sponsor.body.context, /\[key\]/);
          assert.equal(
            sponsor.body.context.includes("alice@example.com"),
            false,
          );
          assert.equal(
            sponsor.body.context.includes("sk-abcdefghijklmnop"),
            false,
          );
          assert.equal(gateway.state.gravityHits.length, gravityBefore + 1);
          const hit = gateway.state.gravityHits.at(-1);
          assert.equal(hit.path, "/gravity/imp-1");
          assert.equal(hit.userAgent, "clixad-cli");
          const impression = gateway.state.impressionRequests.at(-1);
          assert.equal(impression.token, "fresh");
          assert.equal(impression.surface, "terminal");
          assert.equal(impression.body.impressions.length, 2);
          assert.deepEqual(
            impression.body.impressions.map((item) => item.format),
            ["top_bar", "status_bar"],
          );
          assert.equal(impression.body.impressions[0].serve_token, "line-1");
          assert.equal(impression.body.impressions[0].link, "none");
          assert.equal(impression.body.impressions[1].serve_token, "line-2");
          assert.ok(
            impression.body.impressions.every(
              (item) =>
                Number.isInteger(item.visible_ms) && item.visible_ms >= 0,
            ),
          );
          const views = gateway.state.viewRequests.at(-1);
          assert.equal(views.token, "fresh");
          assert.equal(views.body.measure, "measure-1");
          assert.deepEqual(
            views.body.places.map((item) => item.format),
            ["top_bar", "sidebar_card", "status_bar"],
          );
          assert.ok(
            views.body.places.every(
              (item) =>
                Number.isInteger(item.visible_ms) && item.visible_ms >= 0,
            ),
          );
          assert.ok(
            logs.some((line) =>
              line.includes("sponsored card: Factory Ship faster [Open]"),
            ),
          );
          return "gravity card, pixel, 2 line impressions, 3 view places";
        },
      );

      await check(
        "usage card shows the ad-supported free pool and the last sponsored card",
        async () => {
          const usage = await hooks.auth.usage(getFresh);
          assert.equal(usage.plan, "Clixad free tier (ad-supported)");
          assert.equal(usage.user, "fresh@example.com");
          assert.equal(usage.windows.length, 4);
          const [free, sponsored, budget, premium] = usage.windows;
          assert.equal(free.name, "Free today (ad-supported)");
          assert.equal(free.free, true);
          assert.equal(free.aside, undefined);
          assert.equal(free.amount, 15000);
          assert.equal(free.limit, 20000);
          assert.equal(free.unit, "credits");
          assert.equal(free.span, 86400);
          assert.equal(free.resetsAt, nextUtcMidnightIso());
          assert.equal(free.used, 25);
          assert.match(free.display, /15,000 of 20,000 left/);
          assert.match(free.display, /free models use this first/);
          assert.equal(free.models.length, 4);
          assert.equal(sponsored.name, "Sponsored");
          assert.equal(sponsored.aside, true);
          assert.equal(
            sponsored.display,
            "Factory: Ship faster · Open (1 shown)",
          );
          assert.equal(budget.balance, 500);
          assert.equal(budget.notModels.length, 7);
          assert.equal(premium.balance, 0);
          assert.equal(premium.models.length, 7);
          return "4 windows: active free pool, sponsored aside, budget, locked premium";
        },
      );

      await check(
        "repeat turn is deduped and a new turn inside 30 seconds is throttled",
        async () => {
          const sponsorBefore = gateway.state.sponsorRequests.length;
          const chatBefore = gateway.state.chatCalls.length;
          const send = async (content) => {
            const res = await loaderFresh.fetch(
              `${loaderFresh.baseURL}/chat/completions`,
              {
                method: "POST",
                headers: {
                  "content-type": "application/json",
                  "x-clixad-conversation": "sess-ad-1",
                },
                body: JSON.stringify({
                  model: "deepseek-v4.1-flash",
                  messages: [{ role: "user", content }],
                  stream: false,
                }),
              },
            );
            assert.equal(res.status, 200);
            const json = await res.json();
            assert.equal(json.clixad.free, true);
          };
          await send(
            "Deploy alice@example.com with sk-abcdefghijklmnop please",
          );
          await send("Write a haiku about cats");
          await sleep(120);
          assert.equal(gateway.state.chatCalls.length, chatBefore + 2);
          assert.equal(gateway.state.sponsorRequests.length, sponsorBefore);
          return "duplicate context and 30s throttle both skip sponsor direct";
        },
      );

      await check(
        "consent off sends ad-surface none and keeps the free pool off",
        async () => {
          gateway.state.consent = false;
          try {
            const noConsentHooks = await ClixadPlugin(
              { magpie: { cardActions: true } },
              { lang: "en", gatewayUrl: gateway.origin },
            );
            const loader = await noConsentHooks.auth.loader(getLocked);
            const res = await loader.fetch(
              `${loader.baseURL}/chat/completions`,
              {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  model: "deepseek-v4.1-flash",
                  messages: [{ role: "user", content: "ping" }],
                  stream: false,
                }),
              },
            );
            assert.equal(res.status, 200);
            const json = await res.json();
            assert.equal(json.clixad.free, false);
            assert.equal(json.clixad.credits_charged, 2625);
            assert.equal(
              gateway.state.chatCalls.at(-1).headers["x-clixad-ad-surface"],
              "none",
            );
            const usage = await noConsentHooks.auth.usage(getLocked);
            assert.equal(usage.plan, "Clixad free tier (credits only)");
            const [free, ...rest] = usage.windows;
            assert.equal(free.aside, true);
            assert.equal(free.amount, 0);
            assert.equal(free.limit, 0);
            assert.match(free.display, /needs ad consent and the ad layer/);
            assert.equal(
              rest.some((item) => item.name === "Sponsored"),
              false,
            );
            return "surface none, paid response, free pool shown as off";
          } finally {
            gateway.state.consent = true;
          }
        },
      );

      await check(
        "ads false disables the ad layer and the free pool",
        async () => {
          const adsOffHooks = await ClixadPlugin(
            {},
            { lang: "en", gatewayUrl: gateway.origin, ads: false },
          );
          const models = await adsOffHooks.provider.models(
            { models: {} },
            { auth: freshAuth },
          );
          assert.equal(models["deepseek-v4.1-flash"].tag, "uses credits");
          assert.match(
            models["deepseek-v4.1-flash"].description,
            /Uses Clixad credits/,
          );
          assert.match(
            models["deepseek-v4.1-flash"].description,
            /turn ads on in the plugin options/,
          );
          const loader = await adsOffHooks.auth.loader(getFresh);
          const res = await loader.fetch(`${loader.baseURL}/chat/completions`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              model: "deepseek-v4.1-flash",
              messages: [{ role: "user", content: "ping" }],
              stream: false,
            }),
          });
          assert.equal(res.status, 200);
          const json = await res.json();
          assert.equal(json.clixad.free, false);
          assert.equal(
            gateway.state.chatCalls.at(-1).headers["x-clixad-ad-surface"],
            "none",
          );
          const usage = await adsOffHooks.auth.usage(getFresh);
          assert.equal(usage.plan, "Clixad free tier (credits only)");
          const [free, ...rest] = usage.windows;
          assert.equal(free.aside, true);
          assert.match(free.display, /ad layer disabled in plugin options/);
          assert.equal(
            rest.some((item) => item.name === "Sponsored"),
            false,
          );
          return "models credit-tagged, surface none, usage names the disabled option";
        },
      );

      await check(
        "sponsor direct 404 turns the ad surface off for later requests",
        async () => {
          gateway.state.sponsorUnsupported = true;
          try {
            const unsupportedHooks = await ClixadPlugin(
              {},
              { lang: "en", gatewayUrl: gateway.origin },
            );
            const loader = await unsupportedHooks.auth.loader(getFresh);
            const chat = (content) =>
              loader.fetch(`${loader.baseURL}/chat/completions`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  model: "deepseek-v4.1-flash",
                  messages: [{ role: "user", content }],
                  stream: false,
                }),
              });
            const sponsorBefore = gateway.state.sponsorRequests.length;
            const first = await chat("first unsupported probe");
            assert.equal(first.status, 200);
            await first.text();
            assert.ok(
              await waitFor(
                () => gateway.state.sponsorRequests.length > sponsorBefore,
              ),
            );
            await sleep(100);
            assert.equal(
              gateway.state.chatCalls.at(-1).headers["x-clixad-ad-surface"],
              "terminal",
            );
            const models = await unsupportedHooks.provider.models(
              { models: {} },
              { auth: freshAuth },
            );
            assert.equal(models["deepseek-v4.1-flash"].tag, "uses credits");
            const second = await chat("second probe after 404");
            assert.equal(second.status, 200);
            await second.text();
            assert.equal(
              gateway.state.chatCalls.at(-1).headers["x-clixad-ad-surface"],
              "none",
            );
            const usage = await unsupportedHooks.auth.usage(getFresh);
            assert.equal(usage.plan, "Clixad free tier (credits only)");
            assert.equal(
              usage.windows.some((item) => item.name === "Sponsored"),
              false,
            );
            return "terminal once, then none after the 404";
          } finally {
            gateway.state.sponsorUnsupported = false;
          }
        },
      );

      let walletRequestsAfterUsage = 0;

      await check(
        "usage card for the unlocked account shows credits, the active free pool and the sponsored aside",
        async () => {
          assert.ok(
            await waitFor(() =>
              gateway.state.impressionRequests.some(
                (item) => item.token === "unlocked",
              ),
            ),
          );
          const usage = await hooks.auth.usage(getUnlocked);
          assert.equal(usage.plan, "Clixad premium unlocked");
          assert.equal(usage.user, "unlocked@example.com");
          assert.equal(usage.windows.length, 4);
          const [free, sponsored, budget, premium] = usage.windows;
          assert.equal(free.name, "Free today (ad-supported)");
          assert.equal(free.free, true);
          assert.equal(free.aside, undefined);
          assert.equal(free.amount, 5000);
          assert.equal(free.limit, 20000);
          assert.equal(free.unit, "credits");
          assert.equal(free.span, 86400);
          assert.equal(free.resetsAt, nextUtcMidnightIso());
          assert.equal(free.used, 75);
          assert.match(free.display, /5,000 of 20,000 left/);
          assert.match(free.display, /free models use this first/);
          assert.equal(free.models.length, 4);
          assert.equal(sponsored.name, "Sponsored");
          assert.equal(sponsored.aside, true);
          assert.equal(
            sponsored.display,
            "Factory: Ship faster · Open (1 shown)",
          );
          assert.equal(budget.name, "Credits · budget models");
          assert.equal(budget.balance, 30000);
          assert.equal(budget.balanceText, "30,000");
          assert.equal(budget.aside, undefined);
          assert.equal(budget.notModels.length, 7);
          assert.match(budget.display, /\+30,000 usable at 00:00 UTC/);
          assert.equal(premium.name, "Credits · premium models");
          assert.equal(premium.balance, 250000);
          assert.equal(premium.balanceText, "250,000");
          assert.equal(premium.models.length, 7);
          assert.match(
            premium.display,
            /250,000 credits usable on premium models/,
          );
          assert.equal(usage.actions.length, 2);
          assert.equal(usage.actions[0].id, "earn");
          assert.equal(usage.actions[1].id, "topup");
          assert.match(usage.actions[0].confirm, /daily free pool/);
          walletRequestsAfterUsage = gateway.state.walletRequests.length;
          return "4 windows: active free pool, sponsored aside, budget, unlocked premium";
        },
      );

      await check(
        "usage card for the locked account gates premium and shows the active free pool",
        async () => {
          assert.ok(
            await waitFor(() =>
              gateway.state.impressionRequests.some(
                (item) => item.token === "locked",
              ),
            ),
          );
          const usage = await hooks.auth.usage(getLocked);
          assert.equal(usage.plan, "Clixad free tier (ad-supported)");
          assert.equal(usage.user, "locked@example.com");
          assert.equal(usage.windows.length, 4);
          const [free, sponsored, budget, premium] = usage.windows;
          assert.equal(free.name, "Free today (ad-supported)");
          assert.equal(free.free, true);
          assert.equal(free.aside, undefined);
          assert.equal(free.amount, 12340);
          assert.equal(free.limit, 20000);
          assert.equal(free.used, 38.3);
          assert.match(free.display, /12,340 of 20,000 left/);
          assert.match(free.display, /free models use this first/);
          assert.equal(sponsored.name, "Sponsored");
          assert.equal(sponsored.aside, true);
          assert.equal(
            sponsored.display,
            "Factory: Ship faster · Open (1 shown)",
          );
          assert.equal(budget.balance, 1000);
          assert.equal(budget.notModels.length, 7);
          assert.match(budget.display, /\+2,000 usable at 00:00 UTC/);
          assert.equal(premium.balance, 0);
          assert.equal(premium.models.length, 7);
          assert.match(premium.display, /premium locked/);
          assert.match(premium.display, /\$3/);
          return "active free pool, sponsored aside, premium locked window at 0";
        },
      );

      await check("repeat usage reads reuse the wallet cache", async () => {
        const before = gateway.state.walletRequests.length;
        await hooks.auth.usage(getLocked);
        assert.equal(gateway.state.walletRequests.length, before);
        return "no extra wallet request within the cache window";
      });

      await check(
        "check-in maps free_allowance to a free-limit message without credit",
        async () => {
          const first = await hooks.auth.checkin(getLocked);
          assert.equal(first.outcome, "claimed");
          assert.equal(first.streak, 3);
          assert.equal(first.credit, undefined);
          assert.match(first.message, /daily free limit \+500/);
          assert.match(first.message, /no spendable credits/);
          const second = await hooks.auth.checkin(getLocked);
          assert.equal(second.outcome, "done");
          return "claimed free-limit boost, second call done";
        },
      );

      await check(
        "check-in maps legacy credit streaks and invalidates usage",
        async () => {
          const before = gateway.state.walletRequests.length;
          const first = await hooks.auth.checkin(getUnlocked);
          assert.equal(first.outcome, "claimed");
          assert.equal(first.credit, 250);
          assert.equal(first.streak, 2);
          assert.match(first.message, /\+250 credits/);
          const second = await hooks.auth.checkin(getUnlocked);
          assert.equal(second.outcome, "done");
          await hooks.auth.usage(getUnlocked);
          assert.ok(gateway.state.walletRequests.length > before);
          return "claimed 250 credits, usage cache invalidated";
        },
      );

      await check(
        "card actions open the dashboard with a one-time handoff code",
        async () => {
          const earn = await hooks.auth.action(getLocked, {}, { id: "earn" });
          assert.equal(earn.url, "https://app.clixad.io/?c=handoff-code-cked");
          const topup = await hooks.auth.action(getLocked, {}, { id: "topup" });
          assert.equal(topup.url, "https://app.clixad.io");
          assert.equal(gateway.state.handoffRequests.length, 1);
          assert.equal(gateway.state.handoffRequests[0].token, "locked");
          assert.equal(gateway.state.handoffRequests[0].surface, "terminal");
          return "earn mints handoff, topup opens dashboard";
        },
      );

      await check(
        "CLI config import reads ~/.clixad/config.json and enforces tokenGateway",
        async () => {
          const method = hooks.auth.methods[2];
          assert.equal(method.type, "api");
          assert.match(method.label, /credits/i);
          const missing = await method.authorize({}, {});
          assert.equal(missing.type, "failed");
          assert.match(missing.error, /No Clixad CLI sign-in/);

          writeFileSync(
            cliConfigPath,
            JSON.stringify({
              token: TOKENS.locked,
              tokenGateway: gateway.origin,
              gatewayUrl: gateway.origin,
              email: "locked@example.com",
              login: "locked",
              userId: "u-locked",
              model: "deepseek-v4.1-flash",
            }),
            "utf8",
          );
          const ok = await method.authorize({}, {});
          assert.equal(ok.type, "success", ok.error);
          assert.equal(ok.key, TOKENS.locked);
          assert.equal(ok.accountId, "locked@example.com");
          assert.equal(ok.metadata.gatewayUrl, gateway.origin);
          assert.equal(ok.metadata.source, "cli");

          writeFileSync(
            cliConfigPath,
            JSON.stringify({
              token: TOKENS.locked,
              tokenGateway: "https://other.example",
            }),
            "utf8",
          );
          const mismatch = await method.authorize({}, {});
          assert.equal(mismatch.type, "failed");
          assert.match(mismatch.error, /different Clixad gateway/);
          return "missing, matching and mismatched gateway configs";
        },
      );

      await check(
        "paste token validates against the wallet and rejects bad tokens",
        async () => {
          const method = hooks.auth.methods[1];
          assert.equal(method.type, "api");
          assert.match(method.label, /credits/i);
          const ok = await method.authorize({ key: TOKENS.locked }, {});
          assert.equal(ok.type, "success", ok.error);
          assert.equal(ok.key, TOKENS.locked);
          assert.match(ok.accountId, /^clixad:/);
          assert.equal(ok.metadata.gatewayUrl, gateway.origin);
          const bad = await method.authorize({ key: "tok_bad" }, {});
          assert.equal(bad.type, "failed");
          assert.match(bad.error, /refused|invalid|unauthorized/i);
          return "valid pasted token accepted, invalid rejected";
        },
      );

      await check(
        "ad-surface and cli client tag hold across every gateway call",
        async () => {
          assert.deepEqual(gateway.state.headerViolations, []);
          const surfaces = new Set(
            gateway.state.chatCalls.map(
              (call) => call.headers["x-clixad-ad-surface"],
            ),
          );
          assert.ok(surfaces.has("terminal"));
          assert.ok(surfaces.has("none"));
          return `${gateway.state.allRequests.length} requests checked, both surfaces used`;
        },
      );

      const failed = checks.filter((item) => !item.ok);
      const artifact = {
        generatedAt: new Date().toISOString(),
        plugin: { name: "magpie-clixad", version: _internal.VERSION },
        gateway: gateway.origin,
        ok: failed.length === 0,
        checks,
        gating: {
          lockedExposed: 8,
          unlockedExposed: 15,
          premiumIds: _internal.premiumModelIds(
            _internal.fallbackCatalog(),
            Date.now(),
          ),
        },
        ads: {
          settingsRequests: gateway.state.settingsRequests,
          sponsorRequests: gateway.state.sponsorRequests,
          impressionRequests: gateway.state.impressionRequests,
          viewRequests: gateway.state.viewRequests,
          gravityHits: gateway.state.gravityHits,
          logLines: logs.filter((line) => line.includes("sponsored")),
        },
        gatewayTranscript: {
          modelsRequests: gateway.state.modelsRequests,
          packsRequests: gateway.state.packsRequests,
          walletRequests: gateway.state.walletRequests,
          deviceStarts: gateway.state.startRequests.length,
          devicePolls: gateway.state.pollBodies,
          chatCalls: gateway.state.chatCalls,
          handoffRequests: gateway.state.handoffRequests,
          streakRequests: gateway.state.streakRequests,
          headerViolations: gateway.state.headerViolations,
        },
      };
      const dir = join(root, "artifacts");
      mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const jsonPath = join(dir, `e2e-offline-${stamp}.json`);
      const mdPath = join(dir, `e2e-offline-${stamp}.md`);
      writeFileSync(jsonPath, JSON.stringify(artifact, null, 2), "utf8");
      const lines = [
        "# magpie-clixad offline e2e",
        "",
        `- Generated: ${artifact.generatedAt}`,
        `- Plugin: ${artifact.plugin.name} ${artifact.plugin.version}`,
        `- Gateway: fake local server (${gateway.origin})`,
        `- Exposed models: locked ${artifact.gating.lockedExposed}, unlocked ${artifact.gating.unlockedExposed}`,
        `- Ads: ${artifact.ads.sponsorRequests.length} sponsor direct, ${artifact.ads.gravityHits.length} pixels, ${artifact.ads.impressionRequests.length} impression reports, ${artifact.ads.viewRequests.length} view reports`,
        "",
        "| Check | Result | Detail |",
        "|---|---|---|",
        ...checks.map(
          (item) =>
            `| ${item.name} | ${item.ok ? "PASS" : "FAIL"} | ${String(item.detail).replace(/\|/g, "\\|")} |`,
        ),
        "",
        `Overall: ${artifact.ok ? "PASS" : "FAIL"}`,
        "",
      ];
      writeFileSync(mdPath, lines.join("\n"), "utf8");
      console.log(`artifact: ${jsonPath}`);
      console.log(`artifact: ${mdPath}`);

      assert.deepEqual(
        failed,
        [],
        failed.map((item) => `${item.name}: ${item.detail}`).join("; "),
      );
    } finally {
      await gateway.close();
    }
  },
);
