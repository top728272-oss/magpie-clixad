export const PROVIDER = "clixad";
export const VERSION = "0.1.0";

export const DEFAULT_GATEWAY = "https://clixad.onrender.com";
export const DEFAULT_DASHBOARD = "https://app.clixad.io";

export const CLIENT_FALLBACK_VERSION = "0.0.1-beta.59";
export const AD_SURFACE = "none";
export const HEADER_SIGN_IN = "X-Magpie-Sign-In";
export const HEADER_CLIENT = "X-Clixad-Client";
export const HEADER_AD_SURFACE = "X-Clixad-Ad-Surface";
export const CHAT_GZIP_CONTENT_TYPE = "application/vnd.clixad.chat+gzip";

export const ENDPOINTS = {
  models: "/v1/models",
  packs: "/v1/billing/packs",
  deviceStart: "/v1/auth/device/start",
  devicePoll: "/v1/auth/device/poll",
  handoff: "/v1/auth/handoff",
  wallet: "/v1/wallet",
  streak: "/v1/streak/claim",
  chat: "/v1/chat/completions",
};

export const NPM_OPENAI_COMPATIBLE = "@ai-sdk/openai-compatible";

export const FALLBACK_SNAPSHOT_DATE = "2026-12-25";
export const DEFAULT_PREMIUM_UNLOCK_USD = 3;
export const PACK_RATE = { credits: 280000, usd: 3 };

export const CATALOG_TTL_MS = 60_000;
export const USAGE_TTL_OK_MS = 60_000;
export const USAGE_TTL_ERR_MS = 30_000;
export const WALLET_TTL_OK_MS = 60_000;
export const WALLET_TTL_ERR_MS = 30_000;
export const CATALOG_TIMEOUT_MS = 45_000;
export const USAGE_TIMEOUT_MS = 30_000;
export const LOGIN_TIMEOUT_MS = 15_000;
export const STREAK_TIMEOUT_MS = 10_000;
export const HANDOFF_TIMEOUT_MS = 10_000;
export const LOADER_TIMEOUT_MS = 600_000;
export const MAX_JSON_BYTES = 1 << 20;
export const DAY_SPAN_SECONDS = 86_400;
export const DEVICE_UNAVAILABLE_LIMIT_MS = 180_000;

export const CLI_CONFIG_DIR = ".clixad";
export const CLI_CONFIG_FILE = "config.json";

export const DEFAULT_OPTIONS = {
  lang: "auto",
  gatewayUrl: DEFAULT_GATEWAY,
  dashboardUrl: DEFAULT_DASHBOARD,
  cliConfigPath: "",
  debug: false,
};
