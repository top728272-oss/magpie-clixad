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
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString();
}

test("fake gateway e2e: device login, tier gating, credits, loader, usage, check-in and actions", { timeout: 90_000 }, async () => {
  const gateway = await startFakeGateway();
  const tempDir = mkdtempSync(join(tmpdir(), "magpie-clixad-e2e-"));
  const cliConfigPath = join(tempDir, "config.json");
  const checks = [];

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
      { magpie: { cardActions: true } },
      { lang: "en", gatewayUrl: gateway.origin, dashboardUrl: "https://app.clixad.io", cliConfigPath },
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

    await check("device flow signs in and sends the invite only in the poll body", async () => {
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
      unlockedAuth = { type: "api", key: result.key, accountId: result.accountId, metadata: result.metadata };
      assert.equal(gateway.state.startRequests.length, 1);
      assert.equal(gateway.state.startRequests[0].body.includes("invite"), false);
      assert.equal(gateway.state.pollBodies[0].invite, "UNLOCKED");
      return "unlocked account, pending then complete, invite in poll";
    });

    await check("device flow surfaces signup_closed with the waitlist", async () => {
      const flow = await hooks.auth.methods[0].authorize({ invite: "CLOSED" }, {});
      const result = await flow.callback(undefined, {});
      assert.equal(result.type, "failed");
      assert.match(result.error, /Sign-ups are closed/);
      assert.match(result.error, /https:\/\/clixad\.io\/waitlist/);
      return result.error;
    });

    await check("device flow signs in the locked account", async () => {
      const flow = await hooks.auth.methods[0].authorize({}, {});
      const result = await flow.callback(undefined, {});
      assert.equal(result.type, "success", result.error);
      assert.equal(result.key, TOKENS.locked);
      assert.equal(result.accountId, "locked@example.com");
      lockedAuth = { type: "api", key: result.key, accountId: result.accountId, metadata: result.metadata };
      const polls = gateway.state.pollBodies.filter((body) => !body.invite);
      assert.ok(polls.length >= 1);
      return "locked account";
    });

    await check("premium account lists all 15 models with credit tags", async () => {
      const models = await hooks.provider.models({ models: {} }, { auth: unlockedAuth });
      const ids = Object.keys(models);
      assert.equal(ids.length, 15);
      assert.equal(models["gpt-6-sol"].tag, "premium credits");
      assert.equal(models["deepseek-v4.1-flash"].tag, "uses credits");
      assert.equal(models["deepseek-v4.1-flash"].free, undefined);
      assert.equal(models["deepseek-v4.1-flash"].limit.context, 1048576);
      assert.equal(models["deepseek-v4.1-flash"].tool_call, true);
      assert.deepEqual(models["deepseek-v4.1-flash"].modalities, { input: ["text", "image"] });
      assert.equal(models["deepseek-v4.1-flash"].provider.npm, "@ai-sdk/openai-compatible");
      assert.match(models["deepseek-v4.1-flash"].description, /Uses Clixad credits/);
      assert.match(models["deepseek-v4.1-flash"].description, /daily free pool/);
      assert.match(models["gpt-6-sol"].description, /Premium model/);
      for (const model of Object.values(models)) {
        assert.match(model.description, /Uses Clixad credits/);
      }
      assert.ok(Math.abs(models["gpt-5-nano"].cost.input - 0.080357142857) < 1e-6);
      assert.ok(Math.abs(models["gpt-5-nano"].cost.output - 0.642857142857) < 1e-6);
      assert.deepEqual(Object.keys(models["gpt-5-nano"].variants), ["minimal", "low", "medium", "high"]);
      assert.equal(models["gpt-5-nano"].options.reasoningEffort, "medium");
      assert.equal(models["gpt-5-nano"].reasoning, true);
      assert.equal(models["kimi-k2.7-code"].reasoning, false);
      assert.equal(models["kimi-k2.7-code"].variants, undefined);
      assert.equal(models["kimi-k2.5"].reasoning, true);
      assert.deepEqual(Object.keys(models["kimi-k2.5"].variants), ["off"]);
      return "15 models, tags, credits-only descriptions, reasoning variants, cost";
    });

    await check("locked account gates out all 7 premium models", async () => {
      const models = await hooks.provider.models({ models: {} }, { auth: lockedAuth });
      const ids = Object.keys(models);
      assert.equal(ids.length, 8);
      for (const premium of ["kimi-k2.7-code", "gemini-4-hydrogen", "claude-sonnet-5.5", "gpt-6-sol", "kimi-k3", "claude-opus-5.5", "claude-fable-5.2"]) {
        assert.equal(models[premium], undefined, premium);
      }
      assert.ok(ids.includes("gemini-3.8-flash"));
      assert.ok(ids.includes("kimi-k2.5"));
      assert.equal(models["gemini-3.8-flash"].tag, "uses credits");
      return "8 budget models exposed, 7 premium hidden";
    });

    await check("wallet outage keeps premium models gated instead of leaking the full list", async () => {
      const outageHooks = await ClixadPlugin({}, { lang: "en", gatewayUrl: gateway.origin });
      gateway.state.failWallet = true;
      try {
        const models = await outageHooks.provider.models({ models: {} }, { auth: lockedAuth });
        const ids = Object.keys(models);
        assert.equal(ids.length, 8);
        assert.equal(models["gpt-6-sol"], undefined);
        assert.equal(models[Symbol.for("magpie.fellBack")], undefined);
      } finally {
        gateway.state.failWallet = false;
      }
      return "503 wallet still returns 8 budget-only models, no fellBack marker";
    });

    await check("catalog outage uses the account-gated snapshot", async () => {
      gateway.state.failModels = true;
      try {
        const lockedModels = await hooks.provider.models({ models: {} }, { auth: lockedAuth });
        assert.equal(Object.keys(lockedModels).length, 8);
        assert.equal(lockedModels["gpt-6-sol"], undefined);
        assert.equal(lockedModels[Symbol.for("magpie.fellBack")], undefined);
        const unlockedModels = await hooks.provider.models({ models: {} }, { auth: unlockedAuth });
        assert.equal(Object.keys(unlockedModels).length, 15);
        assert.equal(unlockedModels[Symbol.for("magpie.fellBack")], undefined);
      } finally {
        gateway.state.failModels = false;
      }
      return "503 catalog serves the gated 2026-12-25 snapshot for both tiers";
    });

    await check("wallet 401 marks the account as needing a new sign-in", async () => {
      const badHooks = await ClixadPlugin({}, { lang: "en", gatewayUrl: gateway.origin });
      const badAuth = { type: "api", key: "tok_bad", metadata: { gatewayUrl: gateway.origin } };
      await assert.rejects(
        () => badHooks.provider.models({ models: {} }, { auth: badAuth }),
        (err) => err?.signIn === "expired",
      );
      return "signIn expired thrown from provider.models";
    });

    const loaderUnlocked = await hooks.auth.loader(async () => unlockedAuth);
    const loaderLocked = await hooks.auth.loader(async () => lockedAuth);
    const getUnlocked = async () => unlockedAuth;
    const getLocked = async () => lockedAuth;

    await check("loader sends the bearer, client tag and ad-surface none", async () => {
      assert.equal(loaderUnlocked.baseURL, `${gateway.origin}/v1`);
      const before = gateway.state.chatCalls.length;
      const res = await loaderUnlocked.fetch(`${loaderUnlocked.baseURL}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "gpt-6-sol", messages: [{ role: "user", content: "ping" }], stream: false }),
      });
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.choices[0].message.content, "pong");
      assert.equal(gateway.state.chatCalls.length, before + 1);
      const call = gateway.state.chatCalls[before];
      assert.equal(call.token, "unlocked");
      assert.equal(call.model, "gpt-6-sol");
      assert.equal(call.headers["x-clixad-ad-surface"], "none");
      assert.match(call.headers["x-clixad-client"], /^cli\/0\.0\.1-beta\.59$/);
      return "premium call allowed, headers verified";
    });

    await check("loader streams SSE chat unchanged", async () => {
      const res = await loaderLocked.fetch(`${loaderLocked.baseURL}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({ model: "deepseek-v4.1-flash", messages: [{ role: "user", content: "ping" }], stream: true }),
      });
      assert.equal(res.status, 200);
      assert.match(res.headers.get("content-type") ?? "", /event-stream/);
      const text = await res.text();
      assert.match(text, /"credits_charged":2625/);
      assert.match(text, /data: \[DONE\]/);
      return "SSE passthrough with clixad metadata";
    });

    await check("loader blocks a gated premium model before it reaches the gateway", async () => {
      const before = gateway.state.chatCalls.length;
      const res = await loaderLocked.fetch(`${loaderLocked.baseURL}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "claude-sonnet-5.5", messages: [{ role: "user", content: "ping" }], stream: false }),
      });
      assert.equal(res.status, 403);
      const json = await res.json();
      assert.equal(json.error.type, "premium_locked");
      assert.equal(json.error.code, "premium_locked");
      assert.match(json.error.message, /premium/i);
      assert.match(json.error.message, /\$3/);
      assert.equal(gateway.state.chatCalls.length, before);
      return "HTTP 403 OpenAI-shaped premium_locked, no upstream call";
    });

    await check("loader retries a non-JSON edge 403 once with a gzipped body", async () => {
      const before = gateway.state.chatCalls.length;
      const res = await loaderLocked.fetch(`${loaderLocked.baseURL}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "deepseek-v4.1-flash", messages: [{ role: "user", content: "edge-403" }], stream: false }),
      });
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.choices[0].message.content, "pong");
      assert.equal(gateway.state.chatCalls.length, before + 2);
      assert.equal(gateway.state.chatCalls[before].contentType, "application/json");
      assert.equal(gateway.state.chatCalls[before + 1].contentType, "application/vnd.clixad.chat+gzip");
      return "two attempts: plain JSON then gzip";
    });

    await check("loader normalizes 402, 429 and 503 errors into OpenAI-shaped errors", async () => {
      const call = (content, model = "deepseek-v4.1-flash") =>
        loaderLocked.fetch(`${loaderLocked.baseURL}/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model, messages: [{ role: "user", content }], stream: false }),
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
      assert.match(paywallJson.error.message, /Clixad credits are not enough/);
      assert.match(paywallJson.error.message, /not used by Magpie/);

      const limited = await call("force-429");
      assert.equal(limited.status, 429);
      const limitedJson = await limited.json();
      assert.equal(limitedJson.error.type, "paid_user_limit_reached");
      assert.equal(limitedJson.error.message, "Spending limit reached for this account");

      const maintenance = await call("force-503");
      assert.equal(maintenance.status, 503);
      const maintenanceJson = await maintenance.json();
      assert.equal(maintenanceJson.error.type, "maintenance");
      assert.equal(maintenanceJson.error.message, "Clixad is under maintenance");
      return "402 premium/paywall, 429 limit, 503 maintenance";
    });

    await check("loader marks a JSON 401 as expired and an HTML 401 as kept", async () => {
      const badAuth = { type: "api", key: "tok_bad", metadata: { gatewayUrl: gateway.origin } };
      const loaderBad = await hooks.auth.loader(async () => badAuth);
      const expired = await loaderBad.fetch(`${loaderBad.baseURL}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "gpt-5-nano", messages: [{ role: "user", content: "ping" }], stream: false }),
      });
      assert.equal(expired.status, 401);
      assert.equal(expired.headers.get("x-magpie-sign-in"), "expired");
      const expiredJson = await expired.json();
      assert.equal(expiredJson.error.type, "unauthorized");

      const html = await loaderLocked.fetch(`${loaderLocked.baseURL}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "gpt-5-nano", messages: [{ role: "user", content: "html-401" }], stream: false }),
      });
      assert.equal(html.status, 401);
      assert.equal(html.headers.get("x-magpie-sign-in"), "kept");
      assert.match(await html.text(), /proxy sign in/);
      return "JSON 401 expired, HTML 401 kept";
    });

    let walletRequestsAfterUsage = 0;

    await check("usage card for the unlocked account shows credits, free-aside and actions", async () => {
      const usage = await hooks.auth.usage(getUnlocked);
      assert.equal(usage.plan, "Clixad premium unlocked");
      assert.equal(usage.user, "unlocked@example.com");
      assert.equal(usage.windows.length, 3);
      const [free, budget, premium] = usage.windows;
      assert.equal(free.name, "Free today (Clixad terminal only)");
      assert.equal(free.aside, true);
      assert.equal(free.amount, 5000);
      assert.equal(free.limit, 20000);
      assert.equal(free.unit, "credits");
      assert.equal(free.span, 86400);
      assert.equal(free.resetsAt, nextUtcMidnightIso());
      assert.match(free.display, /5,000 of 20,000 left/);
      assert.match(free.display, /not used by Magpie/);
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
      assert.match(premium.display, /250,000 credits usable on premium models/);
      assert.equal(usage.actions.length, 2);
      assert.equal(usage.actions[0].id, "earn");
      assert.equal(usage.actions[1].id, "topup");
      assert.match(usage.actions[0].confirm, /Clixad credits/);
      walletRequestsAfterUsage = gateway.state.walletRequests.length;
      return "3 windows, premium unlocked, 2 card actions";
    });

    await check("usage card for the locked account gates premium and spells out credits only", async () => {
      const usage = await hooks.auth.usage(getLocked);
      assert.equal(usage.plan, "Clixad free tier (credits only)");
      assert.equal(usage.user, "locked@example.com");
      const [free, budget, premium] = usage.windows;
      assert.equal(free.aside, true);
      assert.equal(free.amount, 12340);
      assert.match(free.display, /needs Clixad terminal \+ ad consent/);
      assert.match(free.display, /not used by Magpie/);
      assert.equal(budget.balance, 1000);
      assert.equal(budget.notModels.length, 7);
      assert.match(budget.display, /\+2,000 usable at 00:00 UTC/);
      assert.equal(premium.balance, 0);
      assert.equal(premium.models.length, 7);
      assert.match(premium.display, /premium locked/);
      assert.match(premium.display, /\$3/);
      return "premium locked window at 0, free pool aside only";
    });

    await check("usage is cached for repeat reads", async () => {
      const before = gateway.state.walletRequests.length;
      await hooks.auth.usage(getLocked);
      assert.equal(gateway.state.walletRequests.length, before);
      return "no extra wallet request within TTL";
    });

    await check("check-in maps free_allowance to a free-limit message without credit", async () => {
      const first = await hooks.auth.checkin(getLocked);
      assert.equal(first.outcome, "claimed");
      assert.equal(first.streak, 3);
      assert.equal(first.credit, undefined);
      assert.match(first.message, /daily free limit \+500/);
      assert.match(first.message, /Clixad terminal only/);
      assert.match(first.message, /no spendable credits/);
      const second = await hooks.auth.checkin(getLocked);
      assert.equal(second.outcome, "done");
      return "claimed free-limit boost, second call done";
    });

    await check("check-in maps legacy credit streaks and invalidates usage", async () => {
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
    });

    await check("card actions open the dashboard with a one-time handoff code", async () => {
      const earn = await hooks.auth.action(getLocked, {}, { id: "earn" });
      assert.equal(earn.url, "https://app.clixad.io/?c=handoff-code-cked");
      const topup = await hooks.auth.action(getLocked, {}, { id: "topup" });
      assert.equal(topup.url, "https://app.clixad.io");
      assert.equal(gateway.state.handoffRequests.length, 1);
      assert.equal(gateway.state.handoffRequests[0].token, "locked");
      return "earn mints handoff, topup opens dashboard";
    });

    await check("CLI config import reads ~/.clixad/config.json and enforces tokenGateway", async () => {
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
        JSON.stringify({ token: TOKENS.locked, tokenGateway: "https://other.example" }),
        "utf8",
      );
      const mismatch = await method.authorize({}, {});
      assert.equal(mismatch.type, "failed");
      assert.match(mismatch.error, /different Clixad gateway/);
      return "missing, matching and mismatched gateway configs";
    });

    await check("paste token validates against the wallet and rejects bad tokens", async () => {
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
    });

    await check("ad-surface none and cli client tag hold across every gateway call", async () => {
      assert.deepEqual(gateway.state.headerViolations, []);
      return `${gateway.state.allRequests.length} requests checked`;
    });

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
        premiumIds: _internal.premiumModelIds(_internal.fallbackCatalog(), Date.now()),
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
      "",
      "| Check | Result | Detail |",
      "|---|---|---|",
      ...checks.map((item) => `| ${item.name} | ${item.ok ? "PASS" : "FAIL"} | ${String(item.detail).replace(/\|/g, "\\|")} |`),
      "",
      `Overall: ${artifact.ok ? "PASS" : "FAIL"}`,
      "",
    ];
    writeFileSync(mdPath, lines.join("\n"), "utf8");
    console.log(`artifact: ${jsonPath}`);
    console.log(`artifact: ${mdPath}`);

    assert.deepEqual(failed, [], failed.map((item) => `${item.name}: ${item.detail}`).join("; "));
  } finally {
    await gateway.close();
  }
});
