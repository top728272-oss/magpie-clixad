import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { ClixadPlugin, _internal } from "../index.mjs";
import { fetchCatalog, fetchPacks } from "../src/catalog.mjs";
import { readCliConfig, resolveCliConfigPath } from "../src/cli-config.mjs";
import { DEFAULT_GATEWAY, VERSION } from "../src/constants.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);

function arg(name, fallback = "") {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
}

function maskEmail(email) {
  const [name, domain] = String(email ?? "").split("@");
  if (!domain) return "";
  return `${name.slice(0, 1)}***@${domain}`;
}

const origin = _internal.normalizeGateway(
  arg("gateway", process.env.CLIXAD_GATEWAY_URL || DEFAULT_GATEWAY),
);
let token = String(arg("token", process.env.CLIXAD_TOKEN || "")).trim();
let cliConfig = null;
if (!token) {
  const configPath = resolveCliConfigPath({ cliConfigPath: arg("config", "") });
  const read = readCliConfig(configPath);
  if (read.ok && read.config.tokenGateway === origin) {
    token = read.config.token;
    cliConfig = read.config;
  }
}

const checks = [];
const logs = [];

function record(name, ok, detail, extra = {}) {
  checks.push({ name, ok, detail, ...extra });
  console.log(`  [${ok ? "PASS" : "FAIL"}] ${name}: ${detail}`);
}

console.log("magpie-clixad live e2e");
console.log(`  gateway: ${origin}`);
console.log(
  `  token: ${token ? (cliConfig ? "from Clixad CLI config" : "provided") : "not provided (public checks only)"}`,
);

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
  { lang: "en", gatewayUrl: origin, dashboardUrl: "https://app.clixad.io" },
);

let catalog = null;
try {
  catalog = await fetchCatalog(origin, {});
  record(
    "catalog",
    catalog.models.length > 0,
    `${catalog.models.length} models, cli_latest ${catalog.cliLatest || "-"}`,
    {
      models: catalog.models.length,
      freeModels: catalog.freeModels,
      premiumModels: catalog.models
        .filter((model) => model.access === "premium")
        .map((model) => model.id),
      premiumUnlockUsd: catalog.premiumUnlockUsd,
    },
  );
} catch (err) {
  record("catalog", false, `catalog fetch failed: ${err?.message ?? err}`);
}

try {
  const packs = await fetchPacks(origin, {});
  record(
    "packs",
    packs.enabled && packs.packs.length > 0,
    `${packs.packs.length} packs, enabled=${packs.enabled}`,
    { packs },
  );
} catch (err) {
  record("packs", false, `packs fetch failed: ${err?.message ?? err}`);
}

const cfg = {};
await hooks.config(cfg);
record(
  "config",
  Boolean(cfg.provider?.clixad) &&
    Object.keys(cfg.provider.clixad.models).length === 15,
  `${Object.keys(cfg.provider?.clixad?.models ?? {}).length} fallback models declared`,
);

let usage = null;
let exposedModels = null;
let auth = null;

if (token) {
  const loginMethod = hooks.auth.methods[1];
  const result = await loginMethod.authorize({ key: token }, {});
  if (result.type === "success") {
    auth = {
      type: "api",
      key: result.key,
      accountId: result.accountId,
      metadata: result.metadata,
    };
    record("auth", true, "pasted token verified by GET /v1/wallet");
  } else {
    record("auth", false, `token verification failed: ${result.error}`);
  }
}

if (auth) {
  try {
    exposedModels = await hooks.provider.models({ models: {} }, { auth });
    const ids = Object.keys(exposedModels);
    const premiumIds = catalog
      ? catalog.models
          .filter((model) => model.access === "premium")
          .map((model) => model.id)
      : [];
    const premiumExposed = premiumIds.filter((id) => ids.includes(id));
    const gated =
      premiumIds.length === 0 ||
      premiumExposed.length === 0 ||
      premiumExposed.length === premiumIds.length;
    record(
      "tier-gate",
      gated,
      `${ids.length} models exposed, ${premiumExposed.length}/${premiumIds.length} premium models exposed`,
      { exposed: ids, premiumExposed },
    );
  } catch (err) {
    record(
      "tier-gate",
      false,
      `provider.models failed: ${err?.message ?? err}`,
    );
  }

  try {
    usage = await hooks.auth.usage(async () => auth);
    const windows = usage.windows ?? [];
    const freeWindow = windows[0] ?? null;
    const sponsoredWindow =
      windows.find((item) => item.name === "Sponsored") ?? null;
    record(
      "usage",
      Boolean(usage.plan) && windows.length >= 2 && !usage.error,
      `${usage.plan ?? "-"} | ${windows.map((item) => item.name).join(", ")}`,
      { usage },
    );
    record(
      "ads",
      Boolean(usage.plan) && Boolean(freeWindow),
      sponsoredWindow
        ? `ad layer active | ${freeWindow?.name ?? "-"}`
        : `ad layer off | ${freeWindow?.name ?? "-"}`,
      { adLayerActive: Boolean(sponsoredWindow), freeWindow, sponsoredWindow },
    );
  } catch (err) {
    record("usage", false, `usage failed: ${err?.message ?? err}`);
  }

  if (argv.includes("--claim")) {
    const claim = await hooks.auth.checkin(async () => auth);
    record(
      "checkin",
      ["claimed", "done", "ineligible"].includes(claim?.outcome),
      `${claim?.outcome ?? "-"}: ${claim?.message ?? "-"}`,
      {
        checkin: claim,
      },
    );
  }

  if (argv.includes("--chat")) {
    const model = arg("model", "deepseek-v4.1-flash");
    try {
      const loader = await hooks.auth.loader(async () => auth);
      const started = Date.now();
      const res = await loader.fetch(`${loader.baseURL}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "user", content: "Reply with the single word: pong" },
          ],
          max_tokens: 16,
          stream: false,
        }),
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      const clixad = json?.clixad ?? null;
      const billing = clixad?.free
        ? `free turn, ${clixad.credits_waived ?? 0} credits waived, ${clixad.free_credits_left ?? "?"} free credits left`
        : clixad?.credits_charged !== undefined
          ? `credits charged ${clixad.credits_charged}`
          : "no clixad metadata";
      record(
        "chat",
        res.ok && Boolean(json?.choices?.[0]?.message),
        `${model} HTTP ${res.status}, ${Date.now() - started} ms, ${billing}`,
        { status: res.status, model, clixad, sample: text.slice(0, 300) },
      );
    } catch (err) {
      record("chat", false, `chat failed: ${err?.message ?? err}`);
    }
  }
}

const ok = checks.every((check) => check.ok);
const artifact = {
  generatedAt: new Date().toISOString(),
  plugin: { name: "magpie-clixad", version: VERSION },
  gateway: origin,
  account: auth
    ? {
        accountId: auth.accountId?.startsWith("clixad:")
          ? auth.accountId
          : maskEmail(auth.accountId),
        source: cliConfig ? "cli-config" : "token",
      }
    : null,
  authenticated: Boolean(auth),
  catalog: catalog
    ? {
        served: catalog.models.length,
        cliLatest: catalog.cliLatest,
        freeModels: catalog.freeModels,
        premiumUnlockUsd: catalog.premiumUnlockUsd,
      }
    : null,
  exposed: exposedModels ? Object.keys(exposedModels) : null,
  usage,
  ads: {
    logLines: logs.filter(
      (line) => line.includes("sponsored") || line.includes("ad surface"),
    ),
  },
  checks,
  ok,
  notes: token
    ? argv.includes("--chat")
      ? "chat check uses the ad-funded free pool first and falls back to Clixad credits"
      : "read-only authenticated checks; pass --chat to send one tiny request"
    : "no token available, authenticated checks skipped; run clixad login or pass --token",
};
const dir = join(root, "artifacts");
mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const jsonPath = join(dir, `e2e-live-${stamp}.json`);
const mdPath = join(dir, `e2e-live-${stamp}.md`);
writeFileSync(jsonPath, JSON.stringify(artifact, null, 2), "utf8");
const lines = [
  "# magpie-clixad live e2e",
  "",
  `- Generated: ${artifact.generatedAt}`,
  `- Plugin: ${artifact.plugin.name} ${artifact.plugin.version}`,
  `- Gateway: ${origin}`,
  `- Authenticated: ${artifact.authenticated ? `yes (${artifact.account?.source})` : "no"}`,
  `- Models exposed: ${artifact.exposed ? artifact.exposed.length : "-"}`,
  `- Note: ${artifact.notes}`,
  "",
  "| Check | Result | Detail |",
  "|---|---|---|",
  ...checks.map(
    (check) =>
      `| ${check.name} | ${check.ok ? "PASS" : "FAIL"} | ${String(check.detail).replace(/\|/g, "\\|")} |`,
  ),
  "",
  `Overall: ${ok ? "PASS" : "FAIL"}`,
  "",
];
writeFileSync(mdPath, lines.join("\n"), "utf8");
console.log(`artifact: ${jsonPath}`);
console.log(`artifact: ${mdPath}`);
console.log(ok ? "OVERALL PASS" : "OVERALL FAIL");
process.exitCode = ok ? 0 : 1;
