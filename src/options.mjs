import {
  DEFAULT_DASHBOARD,
  DEFAULT_GATEWAY,
  DEFAULT_OPTIONS,
} from "./constants.mjs";
import { normalizeGateway, sha256Hex, trimSlash } from "./util.mjs";

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function resolveOptions(input, options) {
  const fromOptions = isObject(options) ? options : {};
  const fromOptionsObject = isObject(fromOptions.options)
    ? fromOptions.options
    : {};
  const magpie = isObject(input?.magpie) ? input.magpie : {};
  const magpieOptions = isObject(magpie.options) ? magpie.options : {};
  const magpieOption = isObject(magpie.option) ? magpie.option : {};
  const merged = {
    ...DEFAULT_OPTIONS,
    ...fromOptionsObject,
    ...magpieOptions,
    ...magpieOption,
    ...fromOptions,
  };
  delete merged.options;
  return {
    ...merged,
    lang: String(merged.lang ?? "auto").trim() || "auto",
    gatewayUrl: normalizeGateway(merged.gatewayUrl),
    dashboardUrl: trimSlash(merged.dashboardUrl) || DEFAULT_DASHBOARD,
    cliConfigPath: String(merged.cliConfigPath ?? "").trim(),
    ads: !(
      merged.ads === false ||
      merged.ads === 0 ||
      ["false", "0", "off", "no"].includes(
        String(merged.ads ?? "")
          .trim()
          .toLowerCase(),
      )
    ),
    debug: Boolean(merged.debug),
  };
}

export function resolveGateway(auth, options = {}) {
  const fromAuth = auth?.metadata?.gatewayUrl;
  if (fromAuth) return normalizeGateway(fromAuth);
  return normalizeGateway(options.gatewayUrl || DEFAULT_GATEWAY);
}

export function resolveDashboard(auth, options = {}) {
  const fromAuth = auth?.metadata?.dashboardUrl;
  return (
    trimSlash(fromAuth || options.dashboardUrl || DEFAULT_DASHBOARD) ||
    DEFAULT_DASHBOARD
  );
}

export function accountKey(auth, origin) {
  const token = String(auth?.key ?? "");
  return `${origin}|${sha256Hex(token).slice(0, 16)}`;
}
