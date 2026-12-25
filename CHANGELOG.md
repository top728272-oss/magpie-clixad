# Changelog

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
