# 05 — Decisions, and why

Each of these was a deliberate choice. If you want to reverse one, the reason
it was made is here so you can judge whether it still applies.

## Deployment and security

**`AUTH_MODE=local_noauth` behind Cloudflare Access Service Auth.**
Self-hosted OpenSEO has no API-key mode. `cloudflare_access` mode expects
human sign-ins, but our only client is a backend. So the Worker does no auth itself,
and an Access application with a Service Auth policy admits one service
token. The cost is that Access is the **single** control. The ERP's verifier
script deliberately tries unauthenticated access and fails if it works.

**Access was hand-built, not provisioned by alchemy.** In `local_noauth` mode
alchemy provisions no Access resources. The application and policy were
created over the Cloudflare API and verified to deny unauthenticated
requests **before** the DataForSEO key was added to the Worker.

**No laptop tunnel, and the ERP's SSRF guard was not weakened.** A tunnel to a dev
machine was rejected as a production dependency. The ERP refuses private/localhost
MCP endpoints, so OpenSEO must be on a public HTTPS host, which is why it
runs on Workers.

**The CPU-limit workaround was not applied.** Editing `alchemy.run.ts` so
`local_noauth` skips `limits` was proposed and **explicitly declined**. The
approved path was Workers Paid. Upstream has since solved it properly (see
[04-MERCHANT-CREDENTIALS.md](04-MERCHANT-CREDENTIALS.md#shipping-it)).

**Upstream was not merged.** During the verification phase the rule was
"don't pull upstream"; the fork stays on the September base until someone
does the port deliberately.

## Architecture

**Search Console doesn't go through OpenSEO.** A self-hosted OpenSEO holds
one Google credential for its whole workspace, so every merchant's data would
have arrived from one operator's account. Gudz owns a per-merchant Google OAuth
flow instead (scope `webmasters.readonly` only).

**The tool allowlist is code, not configuration.** 7 of 46 tools. We don't
trust upstream's `readOnlyHint` annotations: they're accurate today, but
an upstream release could widen what our agent may do. `get_audit_status`
is annotated non-read-only, so even polling it bills.

**The project id is injected server-side.** Every OpenSEO tool takes a
`projectId`; anyone who can name one can read that project. The ERP derives it
from a verified site and spreads it last, so callers can't override it.

**The spend gate came before any paid call existed.** Estimates take the top of
every quoted rate range. Being wrong on the low side is the one failure the
gate can't recover from.

**`find_serp_competitors` is unreachable.** It bills but publishes no rate.
Unpriced means un-gatable, and un-gatable must mean unreachable. Revisit
only after measuring a real call against the DataForSEO dashboard.

**Paid lookups are mutations, not queries.** Loading a page must never spend
money.

**An `isError: true` tool result is a failure.** The MCP SDK doesn't throw on it.
Treating it as success had been charging for refused calls and caching refusals.

## Merchant-owned billing

**The credential belongs to the request, not to a provider.** The first
implementation added a direct-to-DataForSEO provider. It was deleted because
it bypassed OpenSEO.

**It's sent as a header, held in AsyncLocalStorage, and never put in `props` or tool args.**
Reasons are in [04-MERCHANT-CREDENTIALS.md](04-MERCHANT-CREDENTIALS.md#the-design).

**`spendsCredits` and `billsPlatformCredits` are two flags, not one.** Merging
them would force a choice between charging a merchant's allowance for a call
they paid for themselves, and letting an unpriceable call through because it
happens to be on their card.

**Cache provenance (`billed_to`) is stored, not inferred.** Encoding "who paid"
into the provider kind would split the cache and buy the same answer twice.

**No organization-less `resolveProvider()`.** It existed and was removed.
A provider with no credential means "bill the platform", so resolving a
provider now requires an org id.

**Transport error text is redacted before it becomes a `hint`.** Once a
merchant credential travelled on the request, error text that echoes the
request (in either direction) could carry it back out. This was reproduced in a
test and then fixed. It covers the Access secret too.

## Google OAuth (Search Console)

**The Google app stays in "Testing" mode.** Test users get a clean consent screen.
Publishing unverified shows an "unsafe app" warning with a lifetime cap of 100
users. Publishing verified needs Google review because `webmasters.readonly`
is a *sensitive* scope (not *restricted*, so no paid CASA assessment).
The catch with Testing mode is that refresh tokens expire after 7 days.
