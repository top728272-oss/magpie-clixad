import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { CLI_CONFIG_DIR, CLI_CONFIG_FILE } from "./constants.mjs";
import { trimSlash } from "./util.mjs";

export function resolveCliConfigPath({ cliConfigPath = "", home = homedir() } = {}) {
  const explicit = String(cliConfigPath ?? "").trim();
  if (explicit) return explicit;
  return join(home, CLI_CONFIG_DIR, CLI_CONFIG_FILE);
}

export function readCliConfig(path) {
  const target = String(path ?? "").trim();
  let text;
  try {
    text = readFileSync(target, "utf8");
  } catch (err) {
    const code = String(err?.code ?? "");
    return { ok: false, path: target, reason: code === "ENOENT" ? "missing" : "unreadable" };
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, path: target, reason: "invalid" };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, path: target, reason: "invalid" };
  }
  const token = String(data.token ?? "").trim();
  if (!token) return { ok: false, path: target, reason: "no-token" };
  return {
    ok: true,
    path: target,
    config: {
      token,
      tokenGateway: trimSlash(data.tokenGateway),
      gatewayUrl: trimSlash(data.gatewayUrl),
      dashboardUrl: trimSlash(data.dashboardUrl),
      email: String(data.email ?? "").trim(),
      login: String(data.login ?? "").trim(),
      userId: String(data.userId ?? "").trim(),
      model: String(data.model ?? "").trim(),
    },
  };
}
