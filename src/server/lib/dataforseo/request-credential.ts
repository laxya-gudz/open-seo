/**
 * A DataForSEO credential that belongs to ONE request.
 *
 * WHY THIS EXISTS. A self-hosted OpenSEO holds a single `DATAFORSEO_API_KEY`
 * for its whole deployment — fine when the operator owns the DataForSEO
 * account, wrong when each organization owns theirs. The caller (Gudz) holds
 * one encrypted credential per organization and needs the DataForSEO call made
 * on that organization's account, not the deployment's.
 *
 * ⚠️ A TRANSPORT HEADER, NEVER A TOOL ARGUMENT.
 *
 * Tool arguments are declared in `inputSchema`, published by `tools/list`, and
 * visible to whatever model is driving the session. A credential placed there
 * would be schema-visible, model-visible, and the first thing echoed back in a
 * validation error. A transport header is none of those: the MCP layer never
 * sees it, so it cannot appear in a schema, in `tools/list`, in `ToolContext`,
 * or in an argument-validation message.
 *
 * ⚠️ NOTHING PERSISTS. The value lives in `AsyncLocalStorage` for the lifetime
 * of one request and is gone when it unwinds. It is never written to D1, KV,
 * R2, a Durable Object, or a log line. The same mechanism `withPgClient`
 * already uses for the per-request Postgres client.
 *
 * ⚠️ AND IT IS NEVER LOGGED. There is no `console.*` in this file, and the
 * reader below returns the value only to `core.ts`, which puts it straight into
 * an Authorization header. A helper that formatted it for a log line is the one
 * thing this module must not grow.
 */

import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Deliberately generic. A header called `X-DataForSEO-Key` would announce, to
 * anything that saw a request in transit, exactly which vendor's credential it
 * carries and what to try it against.
 */
export const SEO_PROVIDER_CREDENTIAL_HEADER = "x-seo-provider-credential";

const credentialStore = new AsyncLocalStorage<string>();

/**
 * Run `fn` with `credential` as the active DataForSEO credential.
 *
 * `undefined` runs `fn` with no request credential at all, so the env fallback
 * applies — which is what a local-development request without the header does.
 * Deliberately not "store an empty string": absent and blank must behave the
 * same, and a blank Authorization header is worse than none.
 */
export function withRequestCredential<T>(
	credential: string | undefined,
	fn: () => T,
): T {
	const trimmed = credential?.trim();
	if (!trimmed) return fn();
	return credentialStore.run(trimmed, fn);
}

/** The active request's credential, if it brought one. */
export function getRequestCredential(): string | undefined {
	return credentialStore.getStore();
}

/**
 * Pull the credential off an incoming request.
 *
 * ⚠️ THE ONLY PLACE HEADERS ARE READ FOR THIS PURPOSE. Callers pass the
 * `Headers` object, take the one value, and never hold the object — a function
 * that accepted the whole `Request` would invite logging it.
 */
export function readCredentialHeader(headers: Headers): string | undefined {
	return headers.get(SEO_PROVIDER_CREDENTIAL_HEADER)?.trim() || undefined;
}
