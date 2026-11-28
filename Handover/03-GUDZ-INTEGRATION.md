# 03 — How the Gudz ERP uses OpenSEO

All paths below are in `laxya-gudz/delivery-erp`. The integration merged in
PR #19 (squash commit `c43144ea`).

## The one door: `packages/api/src/services/seo/client.ts`

Every request from Gudz to OpenSEO goes through `callSeoTool()`. Nothing else in
the ERP talks to OpenSEO. The things that must hold for every call are enforced
here, once:

| Property | How |
|---|---|
| **Tool allowlist, in code** | `ALLOWED_TOOLS` — 7 of OpenSEO's 46 tools. Anything else returns `tool_not_allowed`. Adding a tool is a code review, not a setting. We don't trust the server's own `readOnlyHint` annotations: they could change in an upstream release. |
| **Paid tools off unless enabled** | `research_keywords` / `get_serp_results` are refused unless `SEO_PAID_ENABLED=true`. |
| **Tenant isolation** | Every project tool needs a `projectId`. The ERP derives it server-side from a site it has proved the caller owns, and spreads it **last** into the arguments, so nothing a caller passes can override it. Neither the browser nor the AI model can name a project. |
| **SSRF guard** | `assertPublicHttpUrl` — the endpoint must be HTTPS on a public host. Private IPs and localhost are refused before any request leaves, which is why a local OpenSEO can't be used without a public tunnel. |
| **Bounded waits** | connect 10 s, call 20 s. |
| **Circuit breaker** | 3 consecutive failures, then 5 minutes of fast refusals. |
| **Failures are values** | Never throws: returns `{ ok: false, code, error, hint }`. A thrown error would end a merchant's chat turn. |
| **`isError: true` is a failure** | MCP reports tool refusals in the result body, not as exceptions. Treated as a failure, so a refused call is **released, not charged, and not cached**. This was a real bug found live. |
| **Secrets never echo back** | `redactSecrets()` strips the merchant credential and the Access secret from any transport text before it becomes a `hint`. |
| **Connection per call** | Opened and closed per call; no pooled authenticated socket. |

### The 7 reachable tools

| Tool | Kind | Cost |
|---|---|---|
| `get_search_console_performance` | project read | free |
| `inspect_urls` | project read | free |
| `get_search_opportunities` | project read | free |
| `research_keywords` | project, **paid** | ~100 credits per seed (top of OpenSEO's quoted 30–100) |
| `get_serp_results` | project, **paid** | ~5 credits per keyword at depth 20, +~3 per extra 10 depth |
| `create_project` | provisioning (writes, free) | free |
| `list_projects` | provisioning | free |

Deliberately unreachable, among others: `run_site_audit` and `run_rank_tracker`
(both bill), `get_audit_status` (annotated `readOnlyHint: false`, so polling
it bills too), and **`find_serp_competitors`**. That last one bills with no published rate, and
a call you can't price can't be gated. The competitors feature is fully wired in
the ERP, but the OpenSEO provider refuses it with a typed "not available".
Only the fixture provider returns competitor data.

## Around the door

| Piece | File | What it does |
|---|---|---|
| Provider selection | `services/seo/intel/provider.ts`, `resolve-provider.ts` | `SEO_INTELLIGENCE_PROVIDER=open_seo` uses OpenSEO; anything else means the **fixture** (invented data). **The fixture is refused in production** — it throws, so in production this variable must be `open_seo` or the SEO intel layer errors. `resolveProviderForOrg(orgId)` also loads the org's own DataForSEO credential if it has one. |
| OpenSEO provider | `intel/open-seo-provider.ts` | Translates intel requests into the two paid tool calls; carries the merchant credential when present. |
| The paid service | `intel/intel-service.ts` | The **only** caller of paid tools. Runs the spend flow below. |
| Projects per market | `intel/intel-project.ts`, `services/seo/project-map.ts` | Finds or creates the OpenSEO project for a site + market, server-side. |
| Spend gate | `services/seo/paid-budget.ts`, `paid-spend.ts` | Estimates, checks caps, then reserves, settles or releases. |
| Cache | `intel/intel-cache.ts` | `sf_seo_intel_cache`. TTLs: keyword research 30 days, SERP 24 h, competitors 7 days. Stores `billed_to` (`platform` or `merchant`) so a cache hit reports who actually paid. |
| Merchant credentials | `intel/merchant-credentials.ts`, `routers/seo-credentials.ts` | Org-scoped DataForSEO credential, AES-256-GCM encrypted. Verified against DataForSEO's free `user_data` endpoint on connect. |
| Agent tools | `intel/agent-intel.ts` | Hyperion's market-research tools. Failures map to fixed hints, and no raw provider text reaches the model. |
| Router | `routers/storefront-seo-intel.ts` | tRPC for the dashboard. Paid lookups are **mutations**, never queries, so loading a page can't spend money. |

### The spend flow, for every paid call

```
estimate (top-of-range rates)
  → assertWithinBudget (org cap / site cap / per-call cap, per calendar month UTC)
  → reserveSpend  ── row in sf_seo_spend, status "reserved"
  → callSeoTool
  → settleSpend   (call ran)   or   releaseSpend (call refused / failed)
  → normalise → write cache
```

Two separate flags on a provider decide this:
- `spendsCredits`: does the call cost money at all? This is what gates unpriced tools.
- `billsPlatformCredits`: does it come out of **our** allowance? If false (the
  merchant's own account pays), no `sf_seo_spend` row is reserved and the caps
  don't apply.

## ERP environment (`apps/server/.env`)

| Variable | Required | Notes |
|---|---|---|
| `OPENSEO_MCP_URL` | yes | `https://<worker host>/mcp` |
| `OPENSEO_ACCESS_CLIENT_ID` | yes | Access service token id. **Both or neither**: half a pair counts as unconfigured. |
| `OPENSEO_ACCESS_CLIENT_SECRET` | yes | Access service token secret |
| `SEO_INTELLIGENCE_PROVIDER` | yes | `open_seo`. Anything else means fixture, which is refused in production. |
| `SEO_PAID_ENABLED` | yes | `true` to allow paid lookups. Default off. |
| `SEO_PAID_ORG_CAP_CREDITS` | recommended | default 5000 per org per month |
| `SEO_PAID_SITE_CAP_CREDITS` | recommended | default 1000; clamped to ≤ org cap |
| `SEO_PAID_CALL_CAP_CREDITS` | recommended | default 500; clamped to ≤ site cap |
| `STOREFRONT_SECRETS_KEY` | yes | AES key for every stored third-party secret (merchant DataForSEO credentials, Google tokens, payment secrets). **Changing it orphans every stored secret.** |

**Size the caps against real money.** The default org cap of 5000 credits allows
about 50 keyword-research calls a month. For a demo environment that spends a
small test balance, set them low (e.g. 200 / 100 / 100).

Search Console needs its own variables (`GSC_GOOGLE_CLIENT_ID`,
`GSC_GOOGLE_CLIENT_SECRET`, `BACKEND_URL`, `CORS_ORIGIN`, plus
`STOREFRONT_SECRETS_KEY`). They have nothing to do with OpenSEO. See the ERP's
`apps/server/.env.example`. The Google OAuth redirect URI is
`${BACKEND_URL}/api/seo/gsc/oauth/callback`. The Google app was in "Testing"
mode at handover, so only listed test users can connect, and refresh tokens
expire after 7 days.

## Database

The SEO tables are in `packages/db/src/schema/storefront-seo.ts` (`sf_seo_*`).
- Fresh/local database: `pnpm db:push` creates them.
- **Existing environments** (production): run the idempotent script that
  creates the merchant-credential table and adds `sf_seo_intel_cache.billed_to`:
  ```bash
  pnpm --filter @delivery-erp/db apply:seo-provider-credentials
  ```
  It is a script and not a generated migration because the Drizzle snapshot
  (`0012`) predates every `sf_seo_*` table, so generating would re-emit the
  whole modern schema.

## Where a person sees it

- **`/storefront/seo`** (ERP web): the Search Performance dashboard. Search
  Console panels plus keyword research, SERP, opportunities, and usage & budget.
- **`/settings/integrations`** → DataForSEO: where an organization connects its
  own DataForSEO account. ⚠️ Read [04-MERCHANT-CREDENTIALS.md](04-MERCHANT-CREDENTIALS.md)
  before letting anyone use it in production.
- **The AI chat (Hyperion)**: the market-research tools.

## Quick functional test (spends a little)

1. Health check and verifier script from [02-DEPLOYMENT.md](02-DEPLOYMENT.md#verify-a-deployment).
2. ERP running with the env above, open `/storefront/seo` on a shop with a
   verified domain, and run **one** keyword search.
3. Check that one row appears in `sf_seo_spend` with status `settled`, and one row
   in `sf_seo_intel_cache`.
4. Run the identical search again. It should be a cache hit: no new
   `sf_seo_spend` row and no new DataForSEO charge.
