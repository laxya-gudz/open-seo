# 04 — Merchant-owned DataForSEO billing (the one change in this fork)

## The requirement

1. Gudz provides **no** DataForSEO account in production.
2. Each organization brings its **own** DataForSEO API login + API password,
   entered at `/settings/integrations` in the ERP and stored encrypted.
3. Paid calls must still go **Gudz → self-hosted OpenSEO → DataForSEO**.
4. The merchant credential must **never**:
   - pass through MCP tool arguments
   - be persisted inside OpenSEO
   - reach the browser
5. Production OpenSEO must not depend on a platform-owned `DATAFORSEO_API_KEY`.

## The design

The credential is a property of the **request**, not a separate provider.

```
ERP: resolveProviderForOrg(orgId)
       └─ loads + decrypts the org's credential (or none)
       └─ new OpenSeoProvider(credential)
ERP: callSeoTool({ tool, projectId, merchantCredential })
       └─ adds ONE transport header:  X-SEO-Provider-Credential: base64(login:apiPassword)
OpenSEO: handleSelfHostedOpenSeoMcpRequest
       └─ withRequestCredential(header, () => handle request)     ← AsyncLocalStorage
OpenSEO: DataForSEO client builds Authorization
       └─ getRequestCredential() ?? DATAFORSEO_API_KEY
```

Why each choice:

- **A header, not a tool argument.** Tool arguments are declared in
  `inputSchema`, published by `tools/list`, visible to the model, and echoed
  back in validation errors. A transport header is none of those.
- **AsyncLocalStorage, not `props`.** Anything put in `props` reaches
  `ToolContext`, one refactor away from a tool argument or an error message. In
  ALS only the DataForSEO client can read it, nothing serialises it, and it is
  gone when the request unwinds. Nothing is written to D1/KV.
- **Not in `MCP_CORS_HEADERS`.** This channel is server-to-server only, so browser
  JavaScript can't send it cross-origin.
- **The request credential wins over the env key.** If a request carries one,
  falling back to the deployment key would silently bill the operator for a
  call an organization asked to pay for itself.
- **The header name doesn't name the vendor.** `X-SEO-Provider-Credential`, not
  `X-DataForSEO-Key`, so anything that sees the request in transit doesn't learn
  what to try it against.
- An earlier design made "merchant" a **third provider that called DataForSEO
  directly**. It was deleted because it bypassed OpenSEO, and with it the project
  model, the tool allowlist and the cache.

ERP side: `billsPlatformCredits` is now `credential === undefined`. With a
merchant credential there's no `sf_seo_spend` reservation, the platform caps
don't apply, and the cache row records `billed_to = 'merchant'`.

## What is in this fork

Commit **`d64bcd3`** — `feat(dataforseo): support request-scoped provider credentials`,
on branch `feat/merchant-dataforseo-credential`. 4 files, +385 / −2:

| File | Change |
|---|---|
| `src/server/lib/dataforseo/request-credential.ts` | **new**: the ALS store, `withRequestCredential`, `getRequestCredential`, `readCredentialHeader` |
| `src/server/lib/dataforseo/core.ts` | `getRequestCredential() ?? getRequiredEnvValue("DATAFORSEO_API_KEY")` |
| `src/server/mcp/transport.ts` | wraps the self-hosted handler in `withRequestCredential(readCredentialHeader(request.headers), …)` |
| `src/server/lib/dataforseo/request-credential.test.ts` | **new**: 25 Vitest tests covering header reading, request scoping, isolation between concurrent requests, absence from tool schemas and tool context, no logging, no persistence, and the env fallback |

All 25 pass; typecheck clean; build clean.

## Status

| | |
|---|---|
| ERP side | **merged** (PR #19) |
| This fork's commit | written, tested, pushed to the fork; **not deployed** |
| Live end-to-end test with a real merchant account | **never run**. The deploy was blocked by Workers Free ([02-DEPLOYMENT.md](02-DEPLOYMENT.md#workers-free-blocks-this-deploy)). |

### The hazard while it is not deployed

The running Worker ignores `X-SEO-Provider-Credential`. If an organization
connects its own DataForSEO account in the ERP today:

1. The ERP builds `OpenSeoProvider(credential)`, so `billsPlatformCredits = false`.
2. No `sf_seo_spend` reservation is made and no caps are enforced.
3. The old Worker ignores the header and uses its own `DATAFORSEO_API_KEY`.
4. **The platform's DataForSEO account pays**, while the cache says
   `billed_to = merchant`.

Until the fork is deployed, nobody should complete the DataForSEO connect flow
in production (demoing the screen is fine). Alternatively, keep
`SEO_PAID_ENABLED=false` in production.

## Shipping it

### Recommended: port onto current upstream

Upstream (`every-app/open-seo`) is 645 commits ahead of what we deploy, and
its new deploy file already handles Workers Free on its own
(`deploy/alchemy/alchemy.run.ts` probes the plan and drops CPU limits on
Free). Moving to upstream therefore removes the plan blocker **and** brings 645
commits of fixes.

A dry run (`git merge-tree`) of applying `d64bcd3` onto `upstream/main`
(`v0.1.32`, 23 Nov 2026) shows:

- the two **new files apply cleanly**;
- **`core.ts` and `transport.ts` conflict**, because upstream refactored both.

Where the two hunks go now:

1. **Key resolution moved** from `core.ts` to
   `src/server/lib/provider-access.ts` → `getDataforseoFetch()`. At the top of
   that function, before the gateway and `TREG_API_TOKEN` branches, add:
   ```ts
   const requestCredential = getRequestCredential();
   if (requestCredential) {
     return withHeader("Authorization", `Basic ${requestCredential}`);
   }
   ```
   and import `getRequestCredential` from `@/server/lib/dataforseo/request-credential`.
   Leave `core.ts` as upstream has it.
2. **`src/server/mcp/transport.ts`**: `handleSelfHostedOpenSeoMcpRequest` still
   exists. Wrap its final `return createRequestHandler(props, await supportsMcpApps(request))(…)`
   in `withRequestCredential(readCredentialHeader(request.headers), () => …)`.
   Do **not** add the header to `MCP_CORS_HEADERS`.

Then:
```bash
git checkout -b feat/merchant-credential-v2 upstream/main
git cherry-pick d64bcd3        # resolve the two conflicts as above
npx vitest run src/server/lib/dataforseo src/server/mcp
npx tsc --noEmit
```
Upstream's deploy command and paths changed (`deploy/alchemy/alchemy.run.ts`,
new build steps). Re-read upstream's `docs/SELF_HOSTING_CLOUDFLARE.md` before
deploying, and **check the plan output** (see [02-DEPLOYMENT.md](02-DEPLOYMENT.md#deploy)).
Upstream also renamed and added env vars. Diff `.env.selfhost.example`
against your `.env.selfhost`.

### Alternative: deploy `d64bcd3` as-is

Needs Workers Paid (US$5/month) because of the CPU-limit field. Quicker, but
it keeps you 645 commits behind.

## The live verification that still needs doing

Do it once, after deploy, exactly in this order. It costs one SERP call:

1. Deploy, then run the health / 403 / 405 checks and the verifier script ([02-DEPLOYMENT.md](02-DEPLOYMENT.md#verify-a-deployment)).
2. **Missing-credential first** (only meaningful once the platform
   `DATAFORSEO_API_KEY` is removed from the Worker, which is the target production
   setup; while it is present, an org without its own credential is simply
   billed to the platform and recorded in `sf_seo_spend`). Run a paid action for an
   org with no credential. The product requirement was a clean "connect your
   DataForSEO account" state with no DataForSEO request, no lasting
   reservation and no cache row. **This was never verified.** As written, the ERP
   will likely reserve, get a refusal from OpenSEO ("no key"), release, and show
   a generic "search insights refused that request". Decide whether that's
   acceptable or whether the ERP should check for a credential before calling.
3. Connect a real DataForSEO account at `/settings/integrations`. This uses the free
   `user_data` endpoint and should show status connected and the balance.
4. Run **one** `get_serp_results`: one query, minimum depth, a valid market. Expect:
   real rows, `provider = open_seo`, `billed_to = merchant`, **no change in `sf_seo_spend`**,
   and one cache row written.
5. Repeat the identical request. Expect a cache hit, zero provider calls, no second
   DataForSEO charge, and no new spend row.
6. Disconnect the test credential.

At no point should the credential appear in tool arguments, `tools/list`,
OpenSEO logs, browser payloads, URLs or error text.
