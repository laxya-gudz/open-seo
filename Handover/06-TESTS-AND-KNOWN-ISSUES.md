# 06 — Tests, baselines and known issues

The numbers below were measured in late September 2026 and are **baselines,
not guarantees**. Both repos have moved since. Re-run them before trusting them.

## This repo (OpenSEO fork)

Test runner: **Vitest**.

```bash
pnpm install
npx vitest run --testTimeout=20000                          # full suite
npx vitest run src/server/lib/dataforseo src/server/mcp     # the area the fork touches
npx vitest run src/server/lib/dataforseo/request-credential.test.ts   # the fork's own 25 tests
npx tsc --noEmit
npm run build
```

| Check | Last result (branch `feat/merchant-dataforseo-credential`) |
|---|---|
| Full suite | 1189 / 1190 |
| `dataforseo` + `mcp` | 336 / 336 |
| Fork's own tests | 25 / 25 |
| `tsc --noEmit` | 0 errors |
| `npm run build` | OK |

Known issues:

- **`src/server/features/sam/samSkills.test.ts` › "serves exactly the public
  product skills"** fails. It is **pre-existing upstream**: it fails identically on
  the untouched base commit. Not caused by the fork.
- **`src/server/mcp/oauth-provider.test.ts` is load-sensitive.** It does a cold
  `await import()` inside the test body against Vitest's default 5 s timeout.
  It passes alone, and in the full run once you pass `--testTimeout=20000`. Adding
  the fork's test file was enough extra compile load to tip it over. Its file
  was deliberately not edited, to keep upstream syncs conflict-free.
- **`src/routeTree.gen.ts` is rewritten by every build** with line-ending-only
  changes. Run `git checkout -- src/routeTree.gen.ts` before committing.
- **Builds write secrets into `dist/`.** The audit build prints *"Using secrets
  defined in .env"* and writes `dist/open_seo_audit/.dev.vars`. `dist/` is
  gitignored. Never force-add it.
- CI: upstream ships `.github/workflows/ci.yml` (`pnpm run test:ci`). It never
  ran on `d64bcd3` before this handover push. Whether it runs on the fork depends
  on GitHub Actions being enabled for the fork.

## The ERP (`laxya-gudz/delivery-erp`)

Test runner: **Bun's built-in runner** (`bun:test`). It isn't on PATH on every
machine; install Bun 1.3+.

```bash
cd packages/api
bun test src/services/seo     # the SEO layer: 1023 tests, 34 files
bun test src                  # whole package
```

⚠️ Run `bun test src`, **not** bare `bun test`. After a build, bare `bun test` also
picks up the compiled `dist/` copies and reports about 21 false failures.

| Check | Last result |
|---|---|
| SEO suite | 1023 / 1023 |
| `packages/api` | 3069 pass, 111 skip, 0 fail |
| `packages/api` `pnpm check-types` | 79 errors, all pre-existing, **0 in SEO files** |
| `apps/web` `pnpm check-types` | 0 |
| `pnpm build` (root) | 9 / 9 |

Known issues:

- `src/routers/router-names.test.ts` › "the real appRouter constructs" can time
  out under full-suite load (it imports the whole router). It passes alone in about 3 s.
- `pnpm check-types:tests` fails repo-wide (no `@types/bun`, `import.meta.dir`).
  Pre-existing, unrelated to SEO.
- **The ERP has no CI.** Tests run only when someone runs them.

Notable test files, if you want to understand the guarantees by reading tests:

| File | What it pins down |
|---|---|
| `services/seo/client.test.ts` | the allowlist, SSRF guard, failures-as-values |
| `services/seo/intel/dataforseo-leak.test.ts` | adversarial: every error path stuffed with the credential; asserts nothing escapes and nothing is logged |
| `services/seo/intel/provider-selection.test.ts` | who pays, who decides; the browser can't choose a provider |
| `services/seo/paid-budget.test.ts`, `paid-spend.test.ts` | rates, caps, reserve/settle/release |
| `services/seo/intel/intel-cache.test.ts` | cache keys, TTLs, `billed_to` provenance |
