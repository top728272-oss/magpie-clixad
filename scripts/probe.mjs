import {
  claimStreak,
  fetchSettings,
  fetchWallet,
  startDevice,
} from "../src/api.mjs";
import { adsConsent } from "../src/ads.mjs";
import { fetchCatalog, fetchPacks } from "../src/catalog.mjs";
import { readCliConfig, resolveCliConfigPath } from "../src/cli-config.mjs";
import {
  AD_SURFACE_NONE,
  AD_SURFACE_TERMINAL,
  DEFAULT_GATEWAY,
  VERSION,
} from "../src/constants.mjs";
import { normalizeWallet } from "../src/usage.mjs";
import { formatCredits, maskToken, normalizeGateway } from "../src/util.mjs";

const argv = process.argv.slice(2);

function arg(name, fallback = "") {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
}

const origin = normalizeGateway(
  arg("gateway", process.env.CLIXAD_GATEWAY_URL || DEFAULT_GATEWAY),
);
const asJson = argv.includes("--json");
let token = String(arg("token", process.env.CLIXAD_TOKEN || "")).trim();
let tokenSource = token ? "argument" : "";
if (!token && argv.includes("--from-cli")) {
  const path = resolveCliConfigPath({ cliConfigPath: arg("config", "") });
  const read = readCliConfig(path);
  if (read.ok) {
    token = read.config.token;
    tokenSource = path;
  } else {
    console.log(`cli config: not usable (${read.reason}) at ${path}`);
  }
}

const report = {
  plugin: { name: "magpie-clixad", version: VERSION },
  gateway: origin,
  token: token ? { masked: maskToken(token), source: tokenSource } : null,
  checks: {},
};

console.log("magpie-clixad probe");
console.log(`  gateway: ${origin}`);
console.log(
  `  token: ${token ? `${maskToken(token)} (${tokenSource})` : "not provided (public probes only)"}`,
);

try {
  const catalog = await fetchCatalog(origin, {});
  const premiumIds = catalog.models
    .filter((model) => model.access === "premium")
    .map((model) => model.id);
  report.checks.catalog = {
    ok: true,
    models: catalog.models.length,
    cliLatest: catalog.cliLatest,
    freeModels: catalog.freeModels,
    premiumModels: premiumIds,
    premiumUnlockUsd: catalog.premiumUnlockUsd,
    retiredModels: Object.keys(catalog.retiredModels).length,
  };
  console.log(
    `  catalog: ${catalog.models.length} models (${premiumIds.length} premium, ${catalog.freeModels.length} marked free in the CLI only)`,
  );
  console.log(
    `  cli_latest: ${catalog.cliLatest || "-"} | premium unlock: $${catalog.premiumUnlockUsd}`,
  );
  if (!asJson) {
    for (const model of catalog.models) {
      console.log(
        `    ${model.id.padEnd(22)} ${model.access.padEnd(8)} ${model.free ? "free-cli" : "credits"}  in ${String(model.creditsInput).padStart(9)} out ${String(model.creditsOutput).padStart(9)}`,
      );
    }
  }
} catch (err) {
  report.checks.catalog = { ok: false, error: String(err?.message ?? err) };
  console.log(`  catalog: FAILED (${err?.message ?? err})`);
}

try {
  const packs = await fetchPacks(origin, {});
  report.checks.packs = { ok: true, enabled: packs.enabled, packs };
  console.log(
    `  packs: ${packs.enabled ? `${packs.packs.length} available` : "disabled"}`,
  );
} catch (err) {
  report.checks.packs = { ok: false, error: String(err?.message ?? err) };
  console.log(`  packs: FAILED (${err?.message ?? err})`);
}

try {
  const device = await startDevice(origin, {});
  report.checks.deviceStart = {
    ok: true,
    verificationUri: device.verificationUri,
    userCode: device.userCode,
    interval: device.interval,
    expiresIn: device.expiresIn,
  };
  console.log(
    `  device start: ${device.verificationUri} code ${device.userCode} (expires in ${device.expiresIn}s)`,
  );
} catch (err) {
  report.checks.deviceStart = {
    ok: false,
    status: Number(err?.status ?? 0),
    error: String(err?.message ?? err),
  };
  console.log(
    `  device start: ${Number(err?.status ?? 0) === 501 ? "not configured (501)" : `FAILED (${err?.message ?? err})`}`,
  );
}

if (token) {
  let surface = AD_SURFACE_NONE;
  try {
    const settings = await fetchSettings(origin, token, {});
    const consent = adsConsent(settings);
    surface =
      consent.ok && !argv.includes("--no-ads")
        ? AD_SURFACE_TERMINAL
        : AD_SURFACE_NONE;
    report.checks.ads = {
      ok: true,
      active: surface === AD_SURFACE_TERMINAL,
      reason: argv.includes("--no-ads") ? "no-ads-flag" : consent.reason,
      surface,
      settings,
    };
    console.log(
      `  ads: ${surface === AD_SURFACE_TERMINAL ? "active (surface terminal)" : `off (surface none, ${argv.includes("--no-ads") ? "no-ads-flag" : consent.reason})`}`,
    );
  } catch (err) {
    report.checks.ads = {
      ok: false,
      status: Number(err?.status ?? 0),
      error: String(err?.message ?? err),
    };
    console.log(`  ads: settings FAILED (${err?.message ?? err})`);
  }
  try {
    const raw = await fetchWallet(origin, token, { premium: true, surface });
    const wallet = normalizeWallet(raw);
    report.checks.wallet = {
      ok: true,
      surface,
      balance: wallet.balance,
      plan: wallet.premium?.unlocked
        ? "premium unlocked"
        : surface === AD_SURFACE_TERMINAL
          ? "free tier (ad-supported)"
          : "free tier (credits only)",
      freeTier: wallet.free,
      premium: wallet.premium,
      spendable: wallet.spendable,
    };
    console.log(
      `  wallet: ${formatCredits(wallet.balance)} credits | ${wallet.premium?.unlocked ? "premium unlocked" : "premium locked"}`,
    );
    if (wallet.free) {
      console.log(
        `  free today: ${formatCredits(wallet.free.creditsLeft)} / ${formatCredits(wallet.free.dailyCredits)} credits (${surface === AD_SURFACE_TERMINAL ? "ad-supported free pool" : "Clixad terminal only, not used by Magpie"})`,
      );
    }
    if (wallet.spendable) {
      console.log(
        `  spendable: budget ${formatCredits(wallet.spendable.budget)} | premium ${formatCredits(wallet.spendable.premium)} | after reset ${formatCredits(wallet.spendable.budgetAfterReset)}`,
      );
    }
  } catch (err) {
    report.checks.wallet = {
      ok: false,
      status: Number(err?.status ?? 0),
      error: String(err?.message ?? err),
    };
    console.log(`  wallet: FAILED (${err?.message ?? err})`);
  }
  if (argv.includes("--claim")) {
    try {
      const payload = await claimStreak(origin, token, { surface });
      report.checks.streakClaim = {
        ok: true,
        day: payload.day,
        length: payload.length,
        credits: payload.credits,
        claimed: payload.claimed,
        freeAllowance: Boolean(payload.free_allowance),
      };
      console.log(
        `  streak claim: claimed=${Boolean(payload.claimed)} day ${payload.day}/${payload.length} +${formatCredits(payload.credits)}${payload.free_allowance ? " (daily free limit only)" : " credits"}`,
      );
    } catch (err) {
      report.checks.streakClaim = {
        ok: false,
        status: Number(err?.status ?? 0),
        error: String(err?.message ?? err),
      };
      console.log(`  streak claim: FAILED (${err?.message ?? err})`);
    }
  }
}

if (asJson) console.log(JSON.stringify(report, null, 2));
else
  console.log(
    "  note: chat requests use the ad-funded free pool first when the ad layer is active, then Clixad credits.",
  );
