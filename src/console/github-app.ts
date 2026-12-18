// J-704: the console's GitHub App and the calls front makes to GitHub to sign the owner in (ADR-0021, ADR-0014).
// The app can write contents and pull requests, which pusher needs to open an outcome's pull request (J-703). It
// has no actions or workflows permission, so no token it issues can start a run or change a workflow.
// Tests: tests/J-704/run-link.test.ts.
import type { GitHubApi } from "./session.ts";

/** The permissions the console's GitHub App asks for (`setup:github-app` uses these). */
export const GITHUB_APP_PERMISSIONS: Readonly<Record<string, "read" | "write">> = Object.freeze({
  contents: "write",
  pull_requests: "write",
  metadata: "read",
});

type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<Response>;

const API = "https://api.github.com";
const API_HEADERS = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "factory-console" };

async function ok(res: Response, what: string): Promise<Response> {
  if (!res.ok) throw new Error(`${what}: GitHub answered ${res.status}`);
  return res;
}

/** GitHub's sign-in calls, at GitHub's own addresses. Errors throw, so completeSignIn refuses the sign-in. */
export function githubApi(o: { fetch: Fetch; clientId: string; clientSecret: string }): Required<GitHubApi> {
  const appAuth = `Basic ${Buffer.from(`${o.clientId}:${o.clientSecret}`).toString("base64")}`;
  return {
    async exchangeCode(code) {
      const res = await ok(
        await o.fetch("https://github.com/login/oauth/access_token", {
          method: "POST",
          headers: { accept: "application/json", "content-type": "application/json", "user-agent": "factory-console" },
          body: JSON.stringify({ client_id: o.clientId, client_secret: o.clientSecret, code }),
        }),
        "code exchange",
      );
      const body = (await res.json()) as { access_token?: unknown; error?: unknown };
      if (typeof body.access_token !== "string" || body.access_token === "") throw new Error("code exchange: no token");
      return body.access_token;
    },
    async getUser(accessToken) {
      const res = await ok(await o.fetch(`${API}/user`, { headers: { ...API_HEADERS, authorization: `Bearer ${accessToken}` } }), "user");
      const body = (await res.json()) as { id?: unknown; login?: unknown };
      if (typeof body.id !== "number" || typeof body.login !== "string") throw new Error("user: unexpected answer");
      return { id: body.id, login: body.login };
    },
    async revokeToken(accessToken) {
      await ok(
        await o.fetch(`${API}/applications/${encodeURIComponent(o.clientId)}/token`, {
          method: "DELETE",
          headers: { ...API_HEADERS, authorization: appAuth, "content-type": "application/json" },
          body: JSON.stringify({ access_token: accessToken }),
        }),
        "revoke",
      );
    },
  };
}
