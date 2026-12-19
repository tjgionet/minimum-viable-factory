// The console's GitHub App, created with GitHub's app manifest flow (PRD-007 J-700, ADR-0021, SETUP.md 4.2).
// The owner clicks Create on a pre-filled GitHub page; GitHub sends a one-time code to a local address; the code is
// exchanged for the app's credentials, which go straight to Secrets Manager. Nothing secret is returned, printed,
// written to disk or put on a command line. Tests: tests/J-700/github-app-setup.test.ts.
import { spawnSync } from "node:child_process";
import { GITHUB_APP_PERMISSIONS } from "../../src/console/github-app.ts";

/** The Secrets Manager names the console stack creates (infra/stacks/factory-console.ts). */
export const SECRET_IDS = {
  privateKey: "factory-console/github-app-private-key",
  clientSecret: "factory-console/github-app-client-secret",
} as const;

export interface Manifest {
  name: string;
  url: string;
  hook_attributes: { url: string; active: boolean };
  redirect_url: string;
  callback_urls: string[];
  public: boolean;
  default_permissions: Record<string, string>;
  default_events: string[];
  request_oauth_on_install: boolean;
  setup_on_update: boolean;
}

/** The app: the console's permissions (J-704), sign-in back to the console only, no webhook, private. */
export function appManifest(o: { name: string; consoleUrl: string; homepage: string; redirectUrl: string }): Manifest {
  const consoleUrl = new URL(o.consoleUrl);
  if (consoleUrl.protocol !== "https:") throw new Error(`the console's address must be https, got ${o.consoleUrl}`);
  const redirect = new URL(o.redirectUrl);
  if (redirect.protocol !== "http:" || redirect.hostname !== "127.0.0.1") {
    throw new Error(`GitHub must send the new app's code only to this computer (http://127.0.0.1), got ${o.redirectUrl}`);
  }
  return {
    name: o.name,
    url: o.homepage,
    hook_attributes: { url: o.homepage, active: false },
    redirect_url: o.redirectUrl,
    callback_urls: [new URL("callback", consoleUrl).toString()],
    public: false,
    default_permissions: { ...GITHUB_APP_PERMISSIONS },
    default_events: [],
    request_oauth_on_install: false,
    setup_on_update: false,
  };
}

const attr = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The local page: one form that posts the manifest to GitHub. The owner clicks its button; there is no script. */
export function manifestForm(manifest: Manifest, state: string, what = "the console's GitHub App"): string {
  const heading = `Create ${attr(what)}`;
  const action = `https://github.com/settings/apps/new?state=${encodeURIComponent(state)}`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${heading}</title></head><body>` +
    `<h1>${heading}</h1>` +
    `<p>GitHub will show the app's settings. Check them, then click <b>Create GitHub App</b>.</p>` +
    `<form method="post" action="${attr(action)}">` +
    `<input type="hidden" name="manifest" value="${attr(JSON.stringify(manifest))}">` +
    `<button type="submit">Continue to GitHub</button></form></body></html>`;
}

export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string> }) => Promise<Response>;

/** Exchanges GitHub's one-time code for the new app's answer. Checks the state and the code before calling GitHub. */
export async function conversion(o: { code: string; state: string; expectedState: string; fetch: Fetch }): Promise<Record<string, unknown>> {
  if (o.expectedState === "" || o.state !== o.expectedState) throw new Error("GitHub's return did not carry this run's state; nothing was done");
  if (!/^[A-Za-z0-9._-]{1,200}$/.test(o.code)) throw new Error("GitHub's return carried a malformed code; nothing was done");
  const res = await o.fetch(`https://api.github.com/app-manifests/${o.code}/conversions`, {
    method: "POST",
    headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "factory-setup" },
  });
  if (!res.ok) throw new Error(`GitHub refused the code exchange (${res.status}); the code works once and expires within an hour`);
  return (await res.json()) as Record<string, unknown>;
}

/** Writes one secret. A failure says which secret failed, never with any part of the value in its message. */
export async function putSecretQuietly(putSecret: (secretId: string, value: string) => Promise<void>, secretId: string, value: string): Promise<void> {
  try {
    await putSecret(secretId, value);
  } catch (e) {
    // The message is checked for the value before it is shortened, so no part of a secret is passed on.
    const message = e instanceof Error ? e.message : "unknown error";
    const said = message.includes(value) || value.split("\n").some((line) => line.length >= 8 && message.includes(line))
      ? "(message withheld: it quoted the secret)"
      : message.split("\n")[0]!.slice(0, 200);
    throw new Error(`writing ${secretId} failed: ${said}`);
  }
}

/**
 * Exchanges GitHub's one-time code for the app's credentials and writes the two secrets.
 * Returns only what is not secret. Errors say what failed, never with a credential in the message.
 */
export async function convert(o: {
  code: string; state: string; expectedState: string; fetch: Fetch;
  putSecret(secretId: string, value: string): Promise<void>;
}): Promise<{ id: number; slug: string; clientId: string; htmlUrl: string }> {
  const app = await conversion(o);
  const { id, slug, client_id: clientId, client_secret: clientSecret, pem, html_url: htmlUrl } = app;
  if (typeof id !== "number" || typeof slug !== "string" || typeof clientId !== "string" || typeof htmlUrl !== "string" ||
      typeof clientSecret !== "string" || clientSecret === "" || typeof pem !== "string" || !pem.includes("PRIVATE KEY")) {
    throw new Error("GitHub's answer was missing the app's ID, client ID, client secret or private key; no secret was written");
  }
  for (const [secretId, value] of [[SECRET_IDS.privateKey, pem], [SECRET_IDS.clientSecret, clientSecret]] as const) {
    await putSecretQuietly(o.putSecret, secretId, value);
  }
  return { id, slug, clientId, htmlUrl };
}

/** The AWS CLI arguments that write one secret. The value is passed on standard input, never as an argument. */
export function putSecretCommand(secretId: string, region: string): string[] {
  return [
    "secretsmanager", "put-secret-value",
    "--secret-id", secretId,
    "--secret-string", "file:///dev/stdin",
    "--region", region,
    "--query", "VersionId", "--output", "text",
  ];
}

/**
 * Writes one secret with the AWS CLI, the value on standard input. Node gives a child a socket for standard input,
 * which the CLI cannot open as file:///dev/stdin, so the value goes through cat, which hands the CLI a real pipe.
 * The command and its arguments are passed to sh as positional parameters, never parsed as shell text.
 */
export function writeSecret(secretId: string, value: string, region: string, aws = "aws"): void {
  const r = spawnSync("sh", ["-c", 'cat | "$@"', "sh", aws, ...putSecretCommand(secretId, region)], {
    input: value, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
  });
  if (r.error) throw new Error(`${aws} could not run: ${r.error.message}`);
  if (r.status !== 0) {
    const said = (r.stderr || `${aws} failed`).trim();
    throw new Error(said.includes(value) ? "(message withheld: it quoted the secret)" : said);
  }
}
