import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  getRequestCredential,
  readCredentialHeader,
  SEO_PROVIDER_CREDENTIAL_HEADER,
  withRequestCredential,
} from "./request-credential";

/**
 * The request-scoped DataForSEO credential.
 *
 * A self-hosted deployment holds one key for everybody; a caller that owns its
 * own DataForSEO account needs THAT account billed. The credential therefore
 * arrives as a transport header and lives in AsyncLocalStorage for exactly one
 * request.
 *
 * What these prove: it reaches the client, it never outlives the request, two
 * concurrent requests cannot see each other's, and it cannot reach a tool
 * schema, tool context or a log line — the four places a secret would be
 * discovered far too late.
 */

const CRED_A = "YWNjb3VudC1hOnBhc3N3b3JkLWE=";
const CRED_B = "YWNjb3VudC1iOnBhc3N3b3JkLWI=";

describe("reading the header", () => {
  it("takes the credential off an incoming request", () => {
    const headers = new Headers({ [SEO_PROVIDER_CREDENTIAL_HEADER]: CRED_A });
    expect(readCredentialHeader(headers)).toBe(CRED_A);
  });

  it("is case-insensitive, because Headers is", () => {
    const headers = new Headers({ "X-SEO-Provider-Credential": CRED_A });
    expect(readCredentialHeader(headers)).toBe(CRED_A);
  });

  it("trims, so a stray newline does not become part of the credential", () => {
    const headers = new Headers({
      [SEO_PROVIDER_CREDENTIAL_HEADER]: `  ${CRED_A}  `,
    });
    expect(readCredentialHeader(headers)).toBe(CRED_A);
  });

  it("treats blank as absent — a blank Authorization is worse than none", () => {
    const headers = new Headers({ [SEO_PROVIDER_CREDENTIAL_HEADER]: "   " });
    expect(readCredentialHeader(headers)).toBeUndefined();
  });

  it("returns undefined when the header is missing", () => {
    expect(readCredentialHeader(new Headers())).toBeUndefined();
  });

  it("⚠️ the header name does not name the vendor", () => {
    // Anything that saw a request in transit would otherwise know exactly which
    // provider's credential it carries and what to try it against.
    expect(SEO_PROVIDER_CREDENTIAL_HEADER).not.toMatch(/dataforseo|dfs/i);
  });
});

describe("request scoping", () => {
  it("makes the credential readable inside the scope", () => {
    withRequestCredential(CRED_A, () => {
      expect(getRequestCredential()).toBe(CRED_A);
    });
  });

  it("⚠️ does not leak outside the scope", () => {
    withRequestCredential(CRED_A, () => CRED_A);
    expect(getRequestCredential()).toBeUndefined();
  });

  it("⚠️ a request without the header gets NO store, so env fallback applies", () => {
    // This is what local development and operator-owned deployments rely on.
    withRequestCredential(undefined, () => {
      expect(getRequestCredential()).toBeUndefined();
    });
  });

  it("a blank header also falls through to env", () => {
    withRequestCredential("   ", () => {
      expect(getRequestCredential()).toBeUndefined();
    });
  });

  it("survives an await inside the scope", async () => {
    await withRequestCredential(CRED_A, async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(getRequestCredential()).toBe(CRED_A);
    });
  });

  it("⚠️ CONCURRENT REQUESTS CANNOT SEE EACH OTHER'S CREDENTIAL", async () => {
    /**
     * The failure this guards against is the worst one available: organization
     * A's lookup billed to organization B's DataForSEO account. A module-level
     * variable would do exactly that under any concurrency.
     */
    const seen: string[] = [];

    const first = withRequestCredential(CRED_A, async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      seen.push(`A:${getRequestCredential()}`);
      return getRequestCredential();
    });

    const second = withRequestCredential(CRED_B, async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      seen.push(`B:${getRequestCredential()}`);
      return getRequestCredential();
    });

    const [a, b] = await Promise.all([first, second]);

    expect(a).toBe(CRED_A);
    expect(b).toBe(CRED_B);
    // B finished first, and neither saw the other's value.
    expect(seen).toEqual([`B:${CRED_B}`, `A:${CRED_A}`]);
  });

  it("nested scopes shadow rather than merge", async () => {
    await withRequestCredential(CRED_A, async () => {
      await withRequestCredential(CRED_B, async () => {
        expect(getRequestCredential()).toBe(CRED_B);
      });
      expect(getRequestCredential()).toBe(CRED_A);
    });
  });
});

describe("⚠️ STRUCTURAL: the credential cannot escape", () => {
  const SOURCE = readFileSync(
    join(import.meta.dirname, "request-credential.ts"),
    "utf8",
  );
  const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//g, "").replace(
    /^\s*\/\/.*$/gm,
    "",
  );

  it("⚠️ nothing in this module logs", () => {
    // A log line is where a secret survives longest and is read by the most
    // people. The safest logger is none.
    expect(CODE).not.toContain("console.");
  });

  it("⚠️ nothing persists it", () => {
    for (const sink of ["db", "KV", "R2", "put(", "insert(", "localStorage"]) {
      expect(CODE).not.toContain(sink);
    }
  });

  it("⚠️ it is not exported into tool context or props", () => {
    // Anything reaching ToolContext is one refactor from a tool argument.
    expect(CODE).not.toContain("ToolContext");
    expect(CODE).not.toContain("McpProps");
  });

  it("the reader takes Headers, never a whole Request", () => {
    // A function that accepted the Request would invite logging it.
    expect(CODE).toContain("readCredentialHeader(headers: Headers)");
    expect(CODE).not.toMatch(/readCredentialHeader\([^)]*Request/);
  });
});

describe("⚠️ STRUCTURAL: the credential is absent from the MCP surface", () => {
  const dir = join(import.meta.dirname, "..", "..", "mcp");
  const transport = readFileSync(join(dir, "transport.ts"), "utf8");
  const context = readFileSync(join(dir, "context.ts"), "utf8");

  it("⚠️ the transport reads it but never puts it in props", () => {
    expect(transport).toContain("readCredentialHeader(request.headers)");
    // `props` is what becomes ToolContext. The credential must not be in it.
    const propsCall = transport.slice(
      transport.indexOf("createWorkersOAuthMcpProps({"),
      transport.indexOf("withRequestCredential"),
    );
    expect(propsCall).not.toContain("credential");
  });

  it("⚠️ tool context carries no SEO provider credential", () => {
    /**
     * Asserted against the header name and the ALS accessor, NOT the word
     * "credential" — `context.ts` already says "user-scoped credential" about
     * OAuth identity, which is unrelated and pre-existing. Matching that word
     * would fail on someone else's comment while proving nothing.
     */
    expect(context).not.toContain(SEO_PROVIDER_CREDENTIAL_HEADER);
    expect(context).not.toContain("getRequestCredential");
    expect(context).not.toContain("request-credential");
  });

  it("⚠️ no tool declares it as an input", () => {
    // A transport header cannot appear in inputSchema, and therefore cannot
    // appear in tools/list or be supplied by a model. Asserted rather than
    // assumed, because the cheap mistake is "just add it to the args".
    const toolsDir = join(import.meta.dirname, "..", "..", "mcp", "tools");
    const { readdirSync } = require("node:fs") as typeof import("node:fs");
    const files = readdirSync(toolsDir).filter(
      (f: string) => f.endsWith(".ts") && !f.includes(".test."),
    );
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const source = readFileSync(join(toolsDir, file), "utf8");
      expect(`${file}: ${source}`).not.toContain(
        SEO_PROVIDER_CREDENTIAL_HEADER,
      );
      expect(`${file}: ${source}`).not.toContain("getRequestCredential");
    }
  });
});

describe("⚠️ the DataForSEO client prefers the request credential", () => {
  const CORE = readFileSync(join(import.meta.dirname, "core.ts"), "utf8");

  it("⚠️ request credential wins over the env key", () => {
    /**
     * Falling back to the deployment key while a request credential is present
     * would silently bill the operator for a lookup an organization asked for
     * on its own account.
     */
    const code = CORE.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(code).toContain("getRequestCredential() ??");
    expect(code).toContain('getRequiredEnvValue("DATAFORSEO_API_KEY")');
    // Order matters: the request credential must be first.
    expect(code.indexOf("getRequestCredential()")).toBeLessThan(
      code.indexOf('getRequiredEnvValue("DATAFORSEO_API_KEY")'),
    );
  });

  it("the credential still only ever becomes an Authorization header", () => {
    expect(CORE).toContain("headers.set(\"Authorization\", `Basic ${apiKey}`)");
  });

  it("⚠️ it is never put in a request body", () => {
    // A body is logged by every proxy in between.
    const fetchFn = CORE.slice(
      CORE.indexOf("function createAuthenticatedFetch"),
      CORE.indexOf("type DataforseoRequestOptions"),
    );
    expect(fetchFn.length).toBeGreaterThan(200);
    expect(fetchFn).not.toMatch(/body:.*apiKey/);
  });
});

describe("env fallback for local development", () => {
  /**
   * ⚠️ ASSERTED WITHOUT MOCKING THE MODULE, deliberately.
   *
   * The first version of this spied on `runtime-env` with `vi.spyOn`. That
   * mutates the shared module registry for every other test file in the same
   * vitest worker, and it broke `oauth-provider.test.ts` two directories away —
   * which passed alone and failed in a full run. A test that can only fail
   * somebody else's file is worse than no test.
   *
   * What actually needs proving is the ordering in the resolver, and that is a
   * property of the source: covered by "request credential wins over the env
   * key" above. Here we only prove the runtime half — no store means no request
   * credential, so the `??` falls through to env.
   */
  it("⚠️ no request credential means the env key is what gets used", () => {
    expect(getRequestCredential()).toBeUndefined();
  });

  it("a scope that ends restores the fallback for the next request", async () => {
    await withRequestCredential(CRED_A, async () => {
      expect(getRequestCredential()).toBe(CRED_A);
    });
    // Local development, and operator-owned deployments, keep working.
    expect(getRequestCredential()).toBeUndefined();
  });
});
