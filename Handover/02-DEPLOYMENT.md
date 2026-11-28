# 02 — The Cloudflare deployment

## What is deployed

| | |
|---|---|
| Platform | Cloudflare Workers, on the **company** Cloudflare account |
| Workers | main app: Cloudflare service `open-seo-selfhost` (alchemy resource `open-seo`); plus the audit Worker (alchemy resource `open-seo-audit`) |
| Code | upstream commit `3632f408` — branch `checkpoint/deployed-2026-09-21` |
| Deployed | 21 Sep 2026 (Worker last modified 08:06 UTC that day) |
| `/api/health` reports | `version: 0.1.7`, `authMode: local_noauth`, `dataforseo: Set` |
| Tooling | [`alchemy`](https://alchemy.run) infrastructure-as-code, file `alchemy.run.ts`, stage `selfhost` |
| Deploy state | Stored **in the Cloudflare account** (`state: Cloudflare.state()`), not only on the author's laptop |

Resources alchemy manages (from the last deploy plan):

| Resource | Kind |
|---|---|
| `DB` | D1 database (OpenSEO's own data: projects, saved keywords, audits) |
| `KV`, `OAUTH_KV` | KV namespaces |
| `R2` | R2 bucket |
| `open-seo` | the main Worker (app + `/mcp`) |
| `open-seo/AUDIT_ENGINE`, `open-seo/SITE_AUDIT_WORKFLOW` | bindings on the main Worker |
| `open-seo-audit` | audit Worker |
| `rank-check-workflow-selfhost`, `site-audit-workflow-selfhost` | Workflows |

> ⚠️ The header of `.env.selfhost` labels this a **"TEMPORARY DEVELOPMENT
> DEPLOYMENT — Option A (Phase 3) … Tear this deployment down when Phase 3
> testing ends."** It never was torn down, and the ERP (and a client demo) now
> rely on it. Decide whether it is the real production deployment and, if so,
> formalise it — see [07-OPEN-ITEMS.md](07-OPEN-ITEMS.md).

## Authentication

Self-hosted OpenSEO only supports two auth modes: `cloudflare_access` and
`local_noauth`. There is no API-key mode when self-hosted.

We run **`AUTH_MODE=local_noauth`**, which means the Worker itself performs
**no authentication at all**. The **only** control in front of it is a
**Cloudflare Access application with a Service Auth policy** (decision
`non_identity`) that admits a single **service token**.

Consequences you must keep in mind:

- If that Access application is ever deleted, misconfigured or detached from
  the hostname, the Worker becomes a **public admin surface with a funded
  DataForSEO key behind it**. The ERP's verifier script exists to catch exactly
  this (it fails if an unauthenticated request succeeds).
- In `local_noauth` mode alchemy **provisions no Access resources**. The Access
  application was **created by hand** (over the Cloudflare API) and is not in
  alchemy state. Don't expect a redeploy to recreate it.
- `TEAM_DOMAIN` and `POLICY_AUD` are set in `.env.selfhost`. At runtime they are
  inert under `local_noauth`. They tell the deploy "Access is hand-managed —
  provision nothing", which is why `ACCESS_ALLOWED_EMAILS` is blank.
- No human can sign in through Access (Service Auth only), so the OpenSEO web UI
  is unreachable from a browser. To use the UI you'd add a second Access policy
  that allows specific emails.

The Gudz backend sends the token on every request as
`CF-Access-Client-Id` / `CF-Access-Client-Secret` headers.

## Environment (`.env.selfhost`, gitignored)

| Variable | State | Meaning |
|---|---|---|
| `AUTH_MODE` | `local_noauth` | No app-level auth; Access is the only control |
| `DATAFORSEO_API_KEY` | set | `base64(login:apiPassword)` of the DataForSEO account OpenSEO bills by default. Set by the author — see [07-OPEN-ITEMS.md](07-OPEN-ITEMS.md) §2 |
| `TEAM_DOMAIN` | set | Access team domain (hand-managed Access) |
| `POLICY_AUD` | set | Access application audience tag |
| `ACCESS_ALLOWED_EMAILS` | blank | Ignored when Access is hand-managed |
| `GOOGLE_CLIENT_ID/SECRET`, `BETTER_AUTH_SECRET` | not set | OpenSEO's own Search Console integration — **deliberately unused**; Gudz does Search Console itself |
| `OPENROUTER_*`, `POSTHOG_*`, `OPENSEO_TELEMETRY_DISABLED` | not set | Optional upstream features |

The template is `.env.selfhost.example`.

## Prerequisites to deploy

- **Node 22.15 or newer.** The preflight says 22.6+, but on 22.14 the deploy
  failed with `registerHooks` undefined (added in 22.15). Last used: 22.23.2.
- `pnpm install`
- `pnpm alchemy login` — sign in to the **company** Cloudflare account. Because
  Access is hand-managed, the `access:write` scope is not required. The OAuth
  session lasts about an hour; log in again if a deploy says you're
  unauthenticated.
- `.env.selfhost` with the values above (copy from the author's machine or
  rebuild from the sources listed in the README — never commit it).

## Deploy

```bash
pnpm deploy:selfhost
```

That runs: preflight → `vite build --mode selfhost` → `tsc --noEmit` →
`pnpm alchemy deploy --env-file .env.selfhost --stage selfhost`.

**Read the plan before approving it.** On a correct, existing deployment it
looks like this (from the last attempt):

```
Plan: 2 to update, 6 to noop
[DB] noop   [KV] noop   [OAUTH_KV] noop   [R2] noop
[open-seo] update   [open-seo/AUDIT_ENGINE] update
[open-seo/SITE_AUDIT_WORKFLOW] update   [open-seo-audit] update
[rank-check-workflow-selfhost] noop   [site-audit-workflow-selfhost] noop
```

If the plan says **create** for `DB`, `KV`, `R2` or the Workers, **stop**:
alchemy has lost track of the existing deployment (wrong account, wrong stage,
or state not found) and would build a second, empty copy. Investigate before
continuing.

In an interactive terminal alchemy asks you to approve. In a non-interactive
shell (CI, an AI agent) it refuses with *"Non-interactive terminal detected"* —
add `--yes` to the alchemy step only after you have read the plan.

### Windows gotchas (both hit for real)

1. **`'NODE_OPTIONS' is not recognized as an internal or external command`.**
   pnpm runs package scripts through `cmd.exe`, and the `alchemy` script sets
   `NODE_OPTIONS="…"` inline, which is POSIX-only. Fix per invocation, without
   editing the script:
   ```bash
   npm_config_shell_emulator=true pnpm deploy:selfhost
   ```
   (PowerShell: `$env:npm_config_shell_emulator = "true"` first.) Note that
   `.npmrc` sets `node-options`, so pnpm **replaces** any `NODE_OPTIONS` you
   export yourself — don't try to fix it that way.
2. **Node too old** → see prerequisites.

### Workers Free blocks this deploy

The deployed tree's `alchemy.run.ts` (around lines 385 and 446) adds
`limits: { cpuMs: 300_000 }` to both Workers **unless** `AUTH_MODE` is
`cloudflare_access`. We run `local_noauth`, so the limit is always sent, and
**Workers Free rejects the whole upload**:

```
BadRequest: CPU limits are not supported for the Free plan.
```

This is about the field existing, not its value; no number is accepted. The
deploy is atomic, so nothing is half-applied and the running Worker is
untouched. The last attempt was **22 Sep 2026**, and the account then had only
`R2 Paid` and `Teams Free` subscriptions. Check the current plan before deploying.

Three ways through, in order of preference:

1. **Move to current upstream** — its `deploy/alchemy/alchemy.run.ts` probes the
   account's plan with a throwaway Worker and drops the limits automatically on
   Free (site audits and AI visibility then need Paid; the MCP path we use does
   not). See [04-MERCHANT-CREDENTIALS.md](04-MERCHANT-CREDENTIALS.md#shipping-it).
2. **Workers Paid** (US$5/month) — deploy the current tree unchanged.
3. Extend the existing exemption so `local_noauth` also omits `limits`. The
   author did **not** do this; it was explicitly ruled out at the time.

## Verify a deployment

Run from the **ERP repo** (it holds the service token in `apps/server/.env`).
This prints status codes only, never the secret:

```bash
cd delivery-erp
node -e "
const env=require('fs').readFileSync('apps/server/.env','utf8');
const get=k=>(env.match(new RegExp('^'+k+'=(.*)\$','m'))||[])[1]?.trim();
const base=get('OPENSEO_MCP_URL').replace(/\/mcp\/?$/,'');
const h={'CF-Access-Client-Id':get('OPENSEO_ACCESS_CLIENT_ID'),'CF-Access-Client-Secret':get('OPENSEO_ACCESS_CLIENT_SECRET')};
(async()=>{
  console.log('health, with token   :', (await fetch(base+'/api/health',{headers:h})).status, '(want 200)');
  console.log('health, no token     :', (await fetch(base+'/api/health')).status, '(want 403)');
  console.log('/mcp GET, with token :', (await fetch(base+'/mcp',{headers:h})).status, '(want 405 = passed Access, MCP wants POST)');
})();"
```

Then the full go/no-go (lists all tools, checks the count is 46, and **fails
if unauthenticated access works**). It spends nothing unless you pass `--spend`:

```bash
cd delivery-erp/packages/api
bun run scripts/verify-openseo-connection.ts
```

`/api/health` with the token returns JSON like
`{"status":"ok","version":"0.1.7","authMode":"local_noauth","checks":{…}}`.

## Rollback

The previous build is `checkpoint/deployed-2026-09-21`. To roll back, check that
branch out and deploy it the same way. D1, KV and R2 data are untouched by a
code redeploy.

`pnpm alchemy destroy` **deletes the D1 database, KV and R2 contents**. Don't
run it unless you mean to throw away OpenSEO's data (projects, saved research).
