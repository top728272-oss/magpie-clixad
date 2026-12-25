import { t } from "./i18n.mjs";
import { describeError, formatCredits, toNumber } from "./util.mjs";

export function checkinOutcome(payload, { lang = "en" } = {}) {
  if (!payload || typeof payload !== "object") {
    return {
      outcome: "failed",
      message: t(lang, "checkinFailed", { reason: t(lang, "errGatewayUnavailable") }),
    };
  }
  if (payload.claimed !== true) {
    return { outcome: "done", message: t(lang, "checkinDone") };
  }
  const day = toNumber(payload.day, 0);
  const length = toNumber(payload.length, 0);
  const credits = toNumber(payload.credits, 0);
  const amount = formatCredits(credits);
  if (payload.free_allowance === true) {
    const out = {
      outcome: "claimed",
      message: t(lang, "checkinClaimedFree", { day, length, credits: amount }),
    };
    if (day > 0) out.streak = day;
    return out;
  }
  const out = {
    outcome: "claimed",
    credit: credits,
    message: t(lang, "checkinClaimedCredits", { day, length, credits: amount }),
  };
  if (day > 0) out.streak = day;
  return out;
}

export function checkinFailure(err, { lang = "en" } = {}) {
  const status = toNumber(err?.status, 0);
  if (status === 401) {
    return { outcome: "failed", message: t(lang, "errSignInExpired"), signIn: "expired" };
  }
  if (status === 404 || status === 405) {
    return { outcome: "ineligible", message: t(lang, "checkinUnavailable") };
  }
  return {
    outcome: "failed",
    message: t(lang, "checkinFailed", { reason: describeError(err, { lang }) }),
  };
}
