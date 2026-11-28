# Handover — self-hosted OpenSEO for Gudz

Written 28 Nov 2026, the author's last day. Read this first if you are picking
up the OpenSEO deployment that powers the SEO intelligence layer in the Gudz
ERP (`laxya-gudz/delivery-erp`).

> **This repository is public** (a GitHub fork of `every-app/open-seo`, and a
> fork of a public repo cannot be made private). So nothing in this folder
> contains a secret, an account id, an email address or a deployment hostname.
> Wherever a real value is needed, the docs say **where it lives** instead.

## What this is, in three sentences

[OpenSEO](https://github.com/every-app/open-seo) is an open-source SEO tool that
exposes its features (keyword research, SERP lookups, site audits, …) as **46
MCP tools**, and buys the underlying data from **DataForSEO**. We run our own
copy of it on **Cloudflare Workers**, locked behind **Cloudflare Access**, and
the Gudz ERP backend is its **only client** — it talks to it over MCP through
one hardened door that can reach just 7 of the 46 tools. Merchants never see
OpenSEO; they see the SEO dashboard inside the ERP.

```
Merchant ─▶ Gudz web (/storefront/seo)
              │ tRPC
              ▼
           Gudz API server ── MCP over HTTPS ──▶ Cloudflare Access ──▶ OpenSEO Worker ──▶ DataForSEO
           (the one door:                         (service token,       (this repo,
            7-tool allowlist,                      Service Auth          AUTH_MODE=local_noauth)
            spend gate, cache)                     policy)

           Google Search Console does NOT go through OpenSEO — Gudz talks to Google directly.
```

## Status in one screen

| Area | State |
|---|---|
| OpenSEO deployed on the company Cloudflare account | **Live** since 21 Sep 2026. Health `200` with the service token, `403` without. Reports version `0.1.7`. |
| What code is deployed | Upstream commit `3632f408` (branch `checkpoint/deployed-2026-09-21`). **No fork changes are deployed.** |
| Gudz ↔ OpenSEO integration (keyword research, SERP, dashboard, spend caps, cache) | **Done and merged** — `laxya-gudz/delivery-erp` PR #19 (squash commit `c43144ea`). Works today on the platform DataForSEO key. |
| Merchant-owned DataForSEO billing — Gudz side | **Merged** in PR #19. |
| Merchant-owned DataForSEO billing — OpenSEO side (this fork) | **Written and tested, NOT deployed.** Commit `d64bcd3` on `feat/merchant-dataforseo-credential`. (The ERP PR #19 description calls it `62bd7b3`: same code, re-authored to the company identity before this push.) |
| Why it isn't deployed | The deploy config in the deployed tree sets a CPU limit that **Workers Free rejects**. Upstream has since fixed this — see [04-MERCHANT-CREDENTIALS.md](04-MERCHANT-CREDENTIALS.md). |
| ⚠️ Live hazard until it is deployed | If any organization connects its own DataForSEO account in the ERP, the **platform key silently pays** with no ledger row and no cap. See [07-OPEN-ITEMS.md](07-OPEN-ITEMS.md) §1. |
| Fork vs upstream | Deployed base is **645 commits behind** upstream (`v0.1.32`, 23 Nov 2026). Not merged on purpose. |
| Credentials | DataForSEO key and the Access service token were set up by the author and **must be rotated / moved to company ownership** ([07-OPEN-ITEMS.md](07-OPEN-ITEMS.md) §2). |

## Files in this folder

1. [01-WHAT-AND-WHY.md](01-WHAT-AND-WHY.md) — what OpenSEO is, why we self-host it, how it was built up, phase by phase.
2. [02-DEPLOYMENT.md](02-DEPLOYMENT.md) — the Cloudflare deployment: resources, auth, env vars, how to deploy and verify, Windows gotchas.
3. [03-GUDZ-INTEGRATION.md](03-GUDZ-INTEGRATION.md) — how the ERP uses it: the one door, the 7 tools, the spend gate, the cache, ERP env vars, the verifier script.
4. [04-MERCHANT-CREDENTIALS.md](04-MERCHANT-CREDENTIALS.md) — the one feature in this fork: design, status, and exactly how to port it onto current upstream and ship it.
5. [05-DECISIONS.md](05-DECISIONS.md) — the design decisions and why each was made.
6. [06-TESTS-AND-KNOWN-ISSUES.md](06-TESTS-AND-KNOWN-ISSUES.md) — how to run tests in both repos, baselines, known flakes.
7. [07-OPEN-ITEMS.md](07-OPEN-ITEMS.md) — **start here after this README**: what is left, in priority order.
8. [08-GIT-AND-BRANCHES.md](08-GIT-AND-BRANCHES.md) — remotes, branches, what each one is, and identity notes.

## Where the real values live (never in this repo)

| Value | Where |
|---|---|
| OpenSEO MCP URL | Gudz `apps/server/.env` → `OPENSEO_MCP_URL`; also Cloudflare dashboard → Workers → `open-seo-selfhost` |
| Cloudflare Access service token (id + secret) | Gudz `apps/server/.env` → `OPENSEO_ACCESS_CLIENT_ID` / `OPENSEO_ACCESS_CLIENT_SECRET`; Cloudflare Zero Trust → Access → Service Auth |
| Access team domain + application AUD | this repo's `.env.selfhost` (gitignored) → `TEAM_DOMAIN`, `POLICY_AUD` |
| DataForSEO API key used by OpenSEO | this repo's `.env.selfhost` (gitignored) → `DATAFORSEO_API_KEY`; also stored as a secret on the Worker |
| Cloudflare login for deploys | `pnpm alchemy login` (per machine) |

`.env`, `.env.selfhost`, `.alchemy/`, `.wrangler/` and `dist/` are all gitignored
— verified before this folder was committed.

## One-paragraph orientation for a new owner

If you only have an hour: read [07-OPEN-ITEMS.md](07-OPEN-ITEMS.md), then run the
health check in [02-DEPLOYMENT.md](02-DEPLOYMENT.md#verify-a-deployment), then
open the ERP's `/storefront/seo` page on a shop and run a keyword search. If
those three things make sense, everything else in this folder is reference.
