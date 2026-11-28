# 07 — Open items, in priority order

## 1. Block the mis-billing path until the fork is deployed (do first)

The ERP lets an organization connect its own DataForSEO account, but the
deployed OpenSEO ignores that credential. So the **platform account pays**,
with no spend row and no caps, while the cache records `billed_to = merchant`.
Details: [04-MERCHANT-CREDENTIALS.md](04-MERCHANT-CREDENTIALS.md#the-hazard-while-it-is-not-deployed).

- [ ] Confirm what production ERP has for `SEO_PAID_ENABLED` and whether any
      organization has a row in `sf_seo_provider_credentials`.
- [ ] Until item 4 ships, either keep `SEO_PAID_ENABLED=false` in production or
      make sure nobody completes the DataForSEO connect flow there.

## 2. Credentials and accounts held by the departing author

The author is leaving. Everything below was set up by them, so access must not
depend on their accounts.

- [ ] **Rotate the Cloudflare Access service token.** The author holds copies,
      and the secret was **partially exposed in an AI-assisted session
      transcript on 21 Sep 2026** and never rotated. Create a new token in
      Zero Trust → Access → Service Auth, add it to the Service Auth policy, then
      update `OPENSEO_ACCESS_CLIENT_ID` / `_SECRET` everywhere the ERP runs
      (local dev, production, any demo environment such as the mentor's), then
      revoke the old token.
- [ ] **Replace the DataForSEO account behind the Worker.** `DATAFORSEO_API_KEY`
      belongs to an account registered to the author's company email, holding a
      small test balance. Move it to a company-owned DataForSEO account (or remove
      it entirely once merchant billing is live, which is the target).
      Changing it means updating `.env.selfhost` and redeploying. A Worker-secret-only
      update (`wrangler secret put DATAFORSEO_API_KEY --name open-seo-selfhost`)
      *may* avoid the plan blocker because it doesn't upload the script, but this
      **wasn't tested**. If you do it, also update `.env.selfhost` so the next deploy
      doesn't revert it.
- [ ] **Move this GitHub fork off the author's account.** It lives at
      `Vishesh-Gudz/open-seo`. Transfer it to the company org, or re-fork, so
      access survives the author's account being retired.
- [ ] Make sure a company admin has owner access to: the Cloudflare account
      (Workers + Zero Trust), the DataForSEO account, and the Google Cloud project
      holding the Search Console OAuth client.

## 3. Decide what this deployment is

`.env.selfhost` calls it a **temporary Phase 3 development deployment** to be
torn down after testing. It wasn't torn down, and the ERP and a client demo
now depend on it.

- [ ] Decide: is it production? If yes, remove the "temporary" framing, write
      down who owns it, and fold in item 4. If no, plan the real production
      deployment and its cut-over.

## 4. Ship merchant-owned billing (port onto upstream, deploy, verify live)

- [ ] Port `d64bcd3` onto current upstream. Two small hunks; exact locations
      are in [04-MERCHANT-CREDENTIALS.md](04-MERCHANT-CREDENTIALS.md#shipping-it).
      This also removes the Workers Free blocker.
      *(Or deploy `d64bcd3` as-is on Workers Paid.)*
- [ ] Deploy and **read the plan**: it should show update/noop, never "create",
      for the existing resources.
- [ ] Run the six-step live verification in
      [04-MERCHANT-CREDENTIALS.md](04-MERCHANT-CREDENTIALS.md#the-live-verification-that-still-needs-doing).
      It costs one SERP call.
- [ ] Then remove the platform `DATAFORSEO_API_KEY` from production, if
      merchant-only billing is the policy.

## 5. Product decision: "no credential" behaviour

- [ ] When an org has no DataForSEO credential and the Worker has no platform
      key, what should the merchant see? The requirement was a clean "connect your
      DataForSEO account" state. The current code most likely shows a generic
      refusal after a reserve/release round-trip. Never verified.

## 6. Upstream drift

- [ ] The deployed base is **645 commits** behind `every-app/open-seo` (v0.1.7 →
      v0.1.32 as of 23 Nov 2026), including security and DataForSEO-handling
      changes. Item 4's port is the natural moment to catch up.
- [ ] After upgrading, re-run the ERP verifier. Its expected tool count is
      hard-coded at 46 (`EXPECTED_TOOL_COUNT`) and will need updating if upstream
      added tools. Also re-check that the 7 allowlisted tool names and their
      argument shapes are unchanged.

## 7. Google Search Console app (ERP side, not OpenSEO)

- [ ] The Google OAuth app is in **Testing** mode: only listed test users can
      connect, and refresh tokens expire after **7 days**. Before real merchants
      use it, apply for Google verification. It's a sensitive scope, needs a privacy
      policy page (the ERP web app has none), domain verification and a demo video,
      and takes weeks.

## 8. Nice to have

- [ ] Competitor discovery (`find_serp_competitors`) is fully wired but
      deliberately refused because it has no published price. To enable it,
      measure one real call on the DataForSEO dashboard, add a rate to
      `paid-budget.ts`, and allowlist the tool.
- [ ] The ERP has no CI. The 1,000+ SEO tests run only when someone runs them.
