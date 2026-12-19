// J-102: the gate GitHub App, created with GitHub's app manifest flow (ADR-0022 point 6, SETUP.md 5).
// The gate writes a product's jobs into its product repository through this app, and merges them there once the
// product's checks pass. The owner installs it only on product repositories, never on the factory's.
// Only the app's private key is kept, straight into Secrets Manager; its client secret is dropped, because no one
// signs in with this app. Tests: tests/J-102/gate-app.test.ts.
import { conversion, putSecretQuietly, type Fetch, type Manifest } from "./github-app.ts";
import { GATE_ENVIRONMENT, GATE_SECRET_ID } from "../stacks/factory-gate.ts";

/** The gate's permissions: write contents and pull requests, read checks. No administration, actions or workflows. */
export const GATE_APP_PERMISSIONS = Object.freeze({
  contents: "write",
  pull_requests: "write",
  checks: "read",
  metadata: "read",
} as const);

/** The app: the gate's permissions, private, no webhook, no events, no sign-in. */
export function gateAppManifest(o: { name: string; homepage: string; redirectUrl: string }): Manifest {
  const redirect = new URL(o.redirectUrl);
  if (redirect.protocol !== "http:" || redirect.hostname !== "127.0.0.1") {
    throw new Error(`GitHub must send the new app's code only to this computer (http://127.0.0.1), got ${o.redirectUrl}`);
  }
  return {
    name: o.name,
    url: o.homepage,
    hook_attributes: { url: o.homepage, active: false },
    redirect_url: o.redirectUrl,
    callback_urls: [],
    public: false,
    default_permissions: { ...GATE_APP_PERMISSIONS },
    default_events: [],
    request_oauth_on_install: false,
    setup_on_update: false,
  };
}

/** Exchanges GitHub's one-time code and writes the private key to the gate's secret. Returns only what is not secret. */
export async function convertGateApp(o: {
  code: string; state: string; expectedState: string; fetch: Fetch;
  putSecret(secretId: string, value: string): Promise<void>;
}): Promise<{ id: number; slug: string; htmlUrl: string }> {
  const { id, slug, pem, html_url: htmlUrl } = await conversion(o);
  if (typeof id !== "number" || typeof slug !== "string" || slug === "" || typeof htmlUrl !== "string" ||
      typeof pem !== "string" || !pem.includes("PRIVATE KEY")) {
    throw new Error("GitHub's answer was missing the app's ID, slug, address or private key; no secret was written");
  }
  await putSecretQuietly(o.putSecret, GATE_SECRET_ID, pem);
  return { id, slug, htmlUrl };
}

const REPOSITORY = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9_][A-Za-z0-9._-]{0,99})$/;

/** The GitHub calls that create the factory-gate environment, limited to main. */
export function gateEnvironmentRequests(repository: string): { method: "PUT" | "POST"; path: string; body: Record<string, unknown> }[] {
  const m = REPOSITORY.exec(repository);
  if (!m) throw new Error(`not an owner/name repository: "${repository}"`);
  const env = `repos/${m[1]}/${m[2]}/environments/${GATE_ENVIRONMENT}`;
  return [
    { method: "PUT", path: env, body: { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } } },
    { method: "POST", path: `${env}/deployment-branch-policies`, body: { name: "main", type: "branch" } },
  ];
}
