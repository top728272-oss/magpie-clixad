# Changelog

## 0.2.0 - 2026-12-28

### Added

- Ad layer so free-tier models draw from the Clixad daily ad-funded free pool before credits: reads
  `GET /v1/account/settings` consent (`ad_context`, `ad_network`, `free_use.allowed`), sends
  `X-Clixad-Ad-Surface: terminal` when active, requests `POST /v1/sponsor/direct?gravity=2` once per
  user turn (30 second throttle, 60 second dedupe) with redacted prompt context and a conversation
  id, fires the Gravity impression pixel, and reports `/v1/sponsor/direct/impression` and
  `/v1/sponsor/direct/views` when the response finishes.
- `chat.headers` hook forwards the Magpie session id as `x-clixad-conversation`; the loader removes
  it before forwarding to Clixad.
- `ads` plugin option (default `true`) to disable the ad layer and keep `X-Clixad-Ad-Surface: none`.
- Usage card: active `Free today (ad-supported)` window, `Sponsored` aside with the last card, and
  `Clixad free tier (ad-supported)` plan; free models tagged `free today` or `free used up` with
  ad-funded descriptions.
- Fallback to the `none` surface when consent is off, settings are unavailable, `ads` is false or
  sponsor direct returns 404.
- NOTICE, README and LICENSE-APACHE now attribute the ad-context redaction rules adapted from the
  Clixad CLI under the Apache License 2.0.

### Changed

- Loader sends `X-Clixad-Ad-Surface: terminal` when consent is on and `none` otherwise; the usage
  cache was removed in favor of the surface-aware wallet cache.
- Sign-in labels, action confirmation and paywall hint mention the ad-funded free pool.
- Fake-gateway E2E expanded from 24 to 31 checks covering the ad protocol, consent off, `ads: false`,
  sponsor direct 404 fallback and header invariants.

## 0.1.0 - 2026-12-25

### Added

- Initial magpie provider plugin for Clixad (`clixad/<model>`), an OpenCode v1 style plugin over the
  Clixad OpenAI-compatible gateway.
- Three sign-in methods: GitHub device flow with optional invite code, pasted Clixad token, and
  read-only import of the local Clixad CLI sign-in (`~/.clixad/config.json`, gateway-bound through
  `tokenGateway`). Static bearer token, no `auth.refresh`.
- Live catalog from `GET /v1/models` with a frozen 2026-12-25 snapshot of 15 models as fallback
  (gated per account; catalog or wallet outages never expose premium models to a locked account),
  reasoning variant levels from `efforts`, and USD-equivalent cost estimates from the cheapest pack.
- Account tier gating: `provider.models` reads `GET /v1/wallet?premium=1` and hides the 7 premium
  models while the account is locked; the loader answers direct gated requests with HTTP 403
  `premium_locked` before they reach the gateway.
- Credits-only behavior is explicit everywhere: model tags (`uses credits`, `premium credits`),
  model descriptions, sign-in labels, usage windows, card actions and check-in messages. The plugin
  sends `X-Clixad-Ad-Surface: none`, never sets Magpie `free`, and shows the Clixad CLI daily free
  pool only as an informational aside.
- Loader error translation into OpenAI-shaped errors for `premium_locked`, paywall, `paid_*`
  limits and maintenance; JSON 401 marked `X-Magpie-Sign-In: expired`, HTML/proxy 401 marked
  `kept`; one gzip retry for non-JSON edge 403 responses.
- Usage card with free-pool aside, budget and premium prepaid windows, earn/topup card actions and
  streak check-in mapping (`free_allowance` vs legacy credits).
- Offline fake-gateway E2E (24 checks, including catalog and wallet outages keeping premium gated)
  and contract checks, plus live probe and live E2E scripts.
- Verified against the installed magpie host: plugin load, CLI-config sign-in, locked-account model
  gating, premium request refusal, budget chat and the usage card.
- Icon taken from the official `https://clixad.io/favicon.svg` duck mark.
