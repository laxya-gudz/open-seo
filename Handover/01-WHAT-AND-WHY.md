# 01 — What this is, why we self-host it, and how it was built

## What OpenSEO is

OpenSEO (`every-app/open-seo`, MIT-licensed) is an SEO product: keyword
research, SERP lookups, backlinks, rank tracking, site audits, an in-app agent.
Two properties make it useful to us:

1. **Everything is exposed as MCP tools** (46 at the version we run). An MCP
   client can call `research_keywords` or `get_serp_results` with a project id
   and get structured JSON back.
2. **It buys its data from DataForSEO** using one API key configured on the
   deployment. We don't integrate DataForSEO's dozens of endpoints ourselves;
   OpenSEO does, and keeps up with their changes.

OpenSEO comes in two forms: a hosted SaaS (`app.openseo.so`, API keys prefixed
`oseo_`) and a self-host edition (Cloudflare Workers via `alchemy`, or Docker).
**We run the self-host edition on Cloudflare Workers.**

## How Gudz uses it

Gudz is a no-code storefront builder inside the ERP. The SEO layer gives each
merchant a **Search Performance dashboard** (`/storefront/seo` in the ERP web
app) and gives the in-app AI agent ("Hyperion") market-research tools.

Two separate data sources feed it:

| Source | Path | Who pays |
|---|---|---|
| Google Search Console (clicks, impressions, queries for the merchant's own site) | **Gudz ↔ Google directly**, per-merchant OAuth. OpenSEO is not involved. | Free |
| Keyword research, SERP results (market data the merchant doesn't own) | **Gudz ↔ OpenSEO (MCP) ↔ DataForSEO** | DataForSEO, per call |

So OpenSEO is used for exactly one thing: **paid market intelligence**. The
ERP backend calls it server-to-server; nothing in a browser and nothing the AI
model writes can reach it directly. Details in [03-GUDZ-INTEGRATION.md](03-GUDZ-INTEGRATION.md).

The OpenSEO **web UI is not used** by anyone. The Access policy in front of the
Worker admits only a service token (no human sign-in), so a browser can't load
it. That is deliberate — see [05-DECISIONS.md](05-DECISIONS.md).

## Why self-host instead of the hosted SaaS

What the code and history actually show:

- **One controlled credential path.** The DataForSEO key sits on our Worker as
  a secret, and the only caller is our backend behind a service token. Nothing
  about a merchant's research leaves infrastructure we operate except the
  DataForSEO call itself.
- **We needed to change the server.** Merchant-owned DataForSEO billing
  ([04-MERCHANT-CREDENTIALS.md](04-MERCHANT-CREDENTIALS.md)) requires OpenSEO
  to accept a per-request credential. That is a code change to OpenSEO, which
  is only possible on a deployment we control.
- Self-hosted OpenSEO has **no API-key auth mode** — only `cloudflare_access`
  or `local_noauth` (`src/server/mcp/transport.ts`). That shaped the auth
  design in [02-DEPLOYMENT.md](02-DEPLOYMENT.md#authentication).

If you find a business reason beyond these (cost, contract, data residency),
it was never written down in code — ask the founder.

## How it was built, in order

The Gudz-side commits are squashed into PR #19 in `laxya-gudz/delivery-erp`, but
the original commit subjects tell the story. Phases, in order:

### Phase 0 — prove the deployment before depending on it
`packages/api/scripts/verify-openseo-connection.ts` in the ERP. A go/no-go
script that checks four things: can our backend list tools, **can anyone else**
(it fails the run if an unauthenticated request succeeds), what the tools are
really called, and what a call really costs (`--spend`). Tool names are
snake_case and were verified against a live instance — an earlier research
pass had them as kebab-case, which would have silently matched nothing.

### Phase 1 — Search Console, first through OpenSEO, then not
Search Console insights were first wired through OpenSEO. That was reversed:
a self-hosted OpenSEO holds **one Google credential for its whole workspace**,
so every merchant's Search Console data would have come from whichever Google
account the operator connected. Gudz now runs its own Google OAuth flow
per merchant and syncs Search Console directly
(`apps/server/src/routes/seo-gsc-oauth.ts`, `services/seo/gsc-*.ts`).

### Phase 2 — the paid layer, gate first
Built in this order, deliberately — the money controls exist before anything
can spend:
1. **Spend gate** (`services/seo/paid-budget.ts`, `paid-spend.ts`): estimate →
   check against org / site / per-call caps → reserve → call → settle or
   release. Rates come from OpenSEO's own tool descriptions, taking the top of
   every quoted range.
2. **Provider seam**: a `FixtureSeoProvider` (fake data, refused in production)
   and an `OpenSeoProvider`, so the dashboard could be built without spending.
3. **Cache** (`intel/intel-cache.ts`): a paid answer is kept and reused, so
   asking the same question twice doesn't bill twice.
4. **A project per market** (`intel/intel-project.ts`): every OpenSEO tool needs
   a `projectId`. Gudz creates/looks up one per site+market **server-side** and
   injects it — the model and the browser can never name a project, which is
   what stops one merchant reading another's research.
5. **The paid intel service** (`intel/intel-service.ts`) — the only code that
   may call a paid tool.
6. Keyword research + SERP endpoints and dashboard, usage & budget panel,
   Hyperion's three market-research tools, the combined opportunity engine
   (Search Console + market data together).

### Phase 3 — deploy to Cloudflare and test live (21–22 Sep 2026)
Deployed with `AUTH_MODE=local_noauth` behind a hand-built Cloudflare Access
**Service Auth** policy. The live run found two real bugs the mocks could not:
- the SERP query shape the live schema actually wants differed from the docs;
- an MCP tool error (`isError: true`) was being **settled as a successful
  charge** and written to the cache — fixed so it is released and not cached.

It also hit DataForSEO error `40104` (account not yet identity-verified), which
is a different thing from a wrong password and is now reported as such.

### Phase 4 — merchant-owned DataForSEO accounts
Requirement: each organization pays DataForSEO with its **own** account; Gudz
provides none in production. A first version made "merchant" a third provider
calling DataForSEO directly — it was **thrown away** because it bypassed
OpenSEO (and with it the project model, allowlist and cache). The final design
keeps OpenSEO in the path and sends the merchant's credential as a per-request
transport header. Gudz side merged; OpenSEO side is the fork commit in this
repo, not yet deployed. Full detail: [04-MERCHANT-CREDENTIALS.md](04-MERCHANT-CREDENTIALS.md).

### Phase 5 — PR and merge
`laxya-gudz/delivery-erp` PR #19 ("Feat/mcp readonly tools"), squash-merged.
The PR description documents the deployment-ordering hazard that is still open.
