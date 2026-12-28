import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import * as entry from "../index.mjs";

const { ClixadPlugin, _internal } = entry;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const iconSvg = readFileSync(join(root, "icon.svg"), "utf8").replace(
  /\r\n/g,
  "\n",
);

test("entry exports only the plugin function and the internal test bag", () => {
  assert.deepEqual(Object.keys(entry).sort(), ["ClixadPlugin", "_internal"]);
  assert.equal(typeof ClixadPlugin, "function");
  assert.equal(typeof _internal, "object");
});

test("plugin returns the hooks magpie calls with three credit-labelled sign-in methods", async () => {
  const hooks = await ClixadPlugin({}, {});
  assert.deepEqual(Object.keys(hooks).sort(), [
    "auth",
    "chat.headers",
    "config",
    "provider",
  ]);
  assert.equal(typeof hooks["chat.headers"], "function");
  assert.equal(hooks.auth.provider, "clixad");
  assert.equal(hooks.auth.methods.length, 3);
  assert.deepEqual(
    hooks.auth.methods.map((method) => method.type),
    ["oauth", "api", "api"],
  );
  for (const method of hooks.auth.methods) {
    assert.match(method.label, /credits/i);
  }
  assert.equal(typeof hooks.auth.loader, "function");
  assert.equal(typeof hooks.auth.usage, "function");
  assert.equal(typeof hooks.auth.checkin, "function");
  assert.equal(typeof hooks.auth.action, "function");
  assert.equal(hooks.auth.refresh, undefined);
  assert.match(hooks.auth.icon, /^data:image\/svg\+xml;base64,/);
  assert.equal(typeof hooks.provider.models, "function");
  assert.equal(hooks.provider.id, "clixad");
});

test("config declares Clixad with the frozen 15-model snapshot and respects user config", async () => {
  const hooks = await ClixadPlugin({}, { lang: "en" });
  const cfg = {};
  await hooks.config(cfg);
  const provider = cfg.provider.clixad;
  assert.equal(provider.name, "Clixad");
  assert.equal(provider.npm, "@ai-sdk/openai-compatible");
  assert.equal(provider.api, "https://clixad.onrender.com/v1");
  assert.equal(Object.keys(provider.models).length, 15);
  assert.equal(provider.models["claude-fable-5.2"].limit.context, 1000000);
  assert.equal(provider.models["claude-fable-5.2"].tag, "premium credits");
  assert.equal(provider.models["gpt-5-nano"].tag, "uses credits");
  assert.equal(provider.models["gpt-5-nano"].free, undefined);

  const existing = { provider: { clixad: { name: "Mine" } } };
  await hooks.config(existing);
  assert.equal(existing.provider.clixad.name, "Mine");
});

test("fallback models never claim to be free and always say credits are used", async () => {
  const hooks = await ClixadPlugin({}, { lang: "en" });
  const models = await hooks.provider.models({ models: {} }, {});
  assert.equal(Object.keys(models).length, 15);
  for (const model of Object.values(models)) {
    assert.notEqual(model.free, true);
    assert.match(model.description, /Uses Clixad credits/);
    assert.equal(model.provider.npm, "@ai-sdk/openai-compatible");
    assert.equal(model.tool_call, true);
    assert.ok(model.limit.context > 0);
  }
  for (const id of [
    "claude-haiku-5.5",
    "deepseek-v4.1-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
  ]) {
    assert.match(models[id].description, /daily free pool/);
    assert.notEqual(models[id].free, true);
  }
  assert.equal(models["kimi-k2.7-code"].reasoning, false);
  assert.deepEqual(Object.keys(models["gpt-5-nano"].variants), [
    "minimal",
    "low",
    "medium",
    "high",
  ]);
});

test("tier gate helpers follow the clixad premium rule and temporary budget promotions", () => {
  assert.equal(_internal.premiumLocked(undefined), true);
  assert.equal(_internal.premiumLocked({ unlocked: false, credits: 0 }), true);
  assert.equal(_internal.premiumLocked({ unlocked: false, credits: 5 }), false);
  assert.equal(_internal.premiumLocked({ unlocked: true, credits: 0 }), false);

  const catalog = _internal.fallbackCatalog();
  const premiumIds = _internal.premiumModelIds(
    catalog,
    Date.parse("2026-12-25T00:00:00Z"),
  );
  assert.equal(premiumIds.length, 7);
  assert.ok(premiumIds.includes("gpt-6-sol"));
  assert.equal(premiumIds.includes("gemini-3.8-flash"), false);
  const expiredPromo = _internal.premiumModelIds(
    catalog,
    Date.parse("2027-01-15T00:00:01Z"),
  );
  assert.equal(expiredPromo.length, 8);
  assert.ok(expiredPromo.includes("gemini-3.8-flash"));

  const locked = _internal.gateCatalog(
    catalog,
    { premium: { unlocked: false, credits: 0 } },
    { now: Date.parse("2026-12-25T00:00:00Z") },
  );
  assert.equal(locked.length, 8);
  const unlocked = _internal.gateCatalog(
    catalog,
    { premium: { unlocked: true, credits: 0 } },
    { now: Date.parse("2026-12-25T00:00:00Z") },
  );
  assert.equal(unlocked.length, 15);
});

test("icon matches the official clixad.io duck mark and package metadata points at the repo", () => {
  assert.match(iconSvg, /viewBox="0 0 14 14"/);
  assert.match(iconSvg, /aria-label="Clixad duck"/);
  assert.match(iconSvg, /#f5b841/);
  const expected = `data:image/svg+xml;base64,${Buffer.from(iconSvg, "utf8").toString("base64")}`;
  assert.equal(_internal.ICON_DATA_URI, expected);
  assert.equal(pkg.magpie.icon, expected);
  assert.equal(pkg.name, "magpie-clixad");
  assert.equal(pkg.version, _internal.VERSION);
  assert.equal(pkg.author, "top728272-oss");
  assert.equal(
    pkg.repository.url,
    "git+https://github.com/top728272-oss/magpie-clixad.git",
  );
  assert.equal(
    pkg.homepage,
    "https://github.com/top728272-oss/magpie-clixad#readme",
  );
  assert.ok(pkg.keywords.includes("magpie-plugin"));
  assert.match(pkg.magpie.summary.en, /credits/i);
});

test("resolveOptions merges function options over magpie options and normalizes the gateway", () => {
  const opts = _internal.resolveOptions(
    {
      magpie: {
        options: {
          lang: "zh",
          debug: false,
          gatewayUrl: "https://one.example/",
        },
      },
    },
    {
      debug: true,
      gatewayUrl: "https://two.example//",
      cliConfigPath: "C:/tmp/config.json",
    },
  );
  assert.equal(opts.lang, "zh");
  assert.equal(opts.debug, true);
  assert.equal(opts.gatewayUrl, "https://two.example");
  assert.equal(opts.dashboardUrl, "https://app.clixad.io");
  assert.equal(opts.cliConfigPath, "C:/tmp/config.json");
  assert.equal(opts.ads, true);
  assert.equal(
    _internal.resolveOptions({ magpie: { options: { ads: "off" } } }, {}).ads,
    false,
  );
  assert.equal(_internal.resolveOptions({}, { ads: false }).ads, false);
  assert.equal(
    _internal.resolveOptions({ magpie: { options: { ads: "false" } } }, {}).ads,
    false,
  );
  assert.equal(_internal.resolveOptions({}, { ads: 0 }).ads, false);
  assert.equal(
    _internal.normalizeGateway("https://x.example//"),
    "https://x.example",
  );
  assert.equal(_internal.normalizeGateway(""), "https://clixad.onrender.com");
});

test("internal bag exposes the collaborators used by the e2e artifact", () => {
  for (const name of [
    "resolveOptions",
    "resolveGateway",
    "normalizeGateway",
    "fallbackCatalog",
    "fallbackModels",
    "normalizeCatalog",
    "gateCatalog",
    "premiumModelIds",
    "premiumLocked",
    "isPremiumAccess",
    "fetchCatalog",
    "fetchWallet",
    "fetchPacks",
    "fetchSettings",
    "sponsorDirect",
    "reportDirectImpressions",
    "reportSponsorViews",
    "networkImpression",
    "createAdLayer",
    "adsConsent",
    "redactAdContext",
    "extractUserTurn",
    "conversationFor",
    "parseGravityCard",
    "parseLines",
    "parseMeasure",
    "startDevice",
    "pollDevice",
    "createHandoff",
    "claimStreak",
    "createMethods",
    "createLoader",
    "buildUsage",
    "buildUsageError",
    "normalizeWallet",
    "checkinOutcome",
    "translateErrorResponse",
    "isClixadErrorBody",
    "readCliConfig",
    "resolveCliConfigPath",
    "formatCredits",
    "nextUtcMidnight",
    "describeError",
    "ICON_DATA_URI",
    "VERSION",
    "FALLBACK_SNAPSHOT_DATE",
    "CLIENT_FALLBACK_VERSION",
    "AD_SURFACE",
    "AD_SURFACE_NONE",
    "AD_SURFACE_TERMINAL",
    "AD_FORMATS",
    "AD_COLS",
    "AD_MIN_GRAVITY_INTERVAL_MS",
    "AD_TURN_DEDUPE_MS",
  ]) {
    assert.notEqual(_internal[name], undefined, name);
  }
  assert.equal(_internal.FALLBACK_SNAPSHOT_DATE, "2026-12-25");
  assert.equal(_internal.CLIENT_FALLBACK_VERSION, "0.0.1-beta.59");
  assert.equal(_internal.AD_SURFACE, "none");
  assert.equal(_internal.AD_SURFACE_NONE, "none");
  assert.equal(_internal.AD_SURFACE_TERMINAL, "terminal");
  assert.deepEqual(_internal.AD_FORMATS, [
    "top_bar",
    "sidebar_card",
    "status_bar",
  ]);
  assert.equal(_internal.AD_COLS, 120);
  assert.equal(_internal.AD_MIN_GRAVITY_INTERVAL_MS, 30000);
  assert.equal(_internal.AD_TURN_DEDUPE_MS, 60000);
});
