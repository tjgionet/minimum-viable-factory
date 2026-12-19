// npm run setup:gate-app -- [--name <app name>] [--region us-east-1] [--apply]
// Creates the gate GitHub App (SETUP.md 5, ADR-0022 point 6): serves a page on this computer that posts the app's
// manifest to GitHub; the owner clicks Create; GitHub sends a one-time code back here; the code is exchanged for the
// app's private key, which goes straight to Secrets Manager on the AWS CLI's standard input. The client secret is
// dropped. Also creates the factory-gate environment, limited to main, which the gate's role trusts.
// Run after FactoryGate is deployed, because the key's secret must exist. Dry run unless --apply.
// Writes only what is not secret (the app's ID, slug and address) to infra/out/gate-app.json.
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { OUT_DIR, parseFlags, run } from "./cli.ts";
import { manifestForm, writeSecret } from "./github-app.ts";
import { convertGateApp, gateAppManifest, gateEnvironmentRequests } from "./gate-app.ts";
import { GATE_ENVIRONMENT, GATE_SECRET_ID } from "../stacks/factory-gate.ts";

const flags = parseFlags(process.argv.slice(2));
const region = flags.one("region") ?? process.env["AWS_REGION"] ?? process.env["AWS_DEFAULT_REGION"];
if (!region) throw new Error("no region: pass --region or set AWS_REGION");
const apply = flags.has("apply");

const repository = run("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
const owner = repository.split("/")[0]!;
const name = flags.one("name") ?? `factory-gate-${owner}`.toLowerCase().slice(0, 34);
try {
  run("aws", ["secretsmanager", "describe-secret", "--secret-id", GATE_SECRET_ID, "--region", region, "--query", "Name", "--output", "text"]);
} catch {
  throw new Error(`The secret ${GATE_SECRET_ID} does not exist in ${region}. Deploy it first: npm run infra:deploy -- FactoryGate --apply`);
}

const environment = gateEnvironmentRequests(repository);
const state = randomBytes(32).toString("base64url");
const server = createServer();
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = (server.address() as { port: number }).port;
const redirectUrl = `http://127.0.0.1:${port}/created`;
const manifest = gateAppManifest({ name, homepage: `https://github.com/${repository}`, redirectUrl });

console.log(`Repository ${repository}. Environment ${GATE_ENVIRONMENT}, limited to main.`);
console.log(`App "${name}": permissions ${JSON.stringify(manifest.default_permissions)}, no sign-in, no webhook, private. Its key goes to ${GATE_SECRET_ID}.`);
if (!apply) {
  server.close();
  console.log("Dry run: nothing created. Re-run with --apply to create the environment, open GitHub and create the app.");
  process.exit(0);
}

for (const call of environment) {
  const r = spawnSync("gh", ["api", "-X", call.method, call.path, "--input", "-"], { input: JSON.stringify(call.body), encoding: "utf8" });
  if (r.status === 0) continue;
  // The branch rule already being there is not a failure: the script can be run again.
  const existing = call.method === "POST"
    ? run("gh", ["api", call.path, "--jq", "[.branch_policies[] | select(.type == \"branch\") | .name] | join(\",\")"])
    : "";
  if (existing.split(",").includes("main")) continue;
  throw new Error(`gh api ${call.method} ${call.path} failed: ${(r.stderr || "").trim()}`);
}
console.log(`Environment ${GATE_ENVIRONMENT} is in place, limited to main.`);

let done = false;
const finished = new Promise<void>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("No answer from GitHub within 15 minutes; nothing was written. Run the script again.")), 15 * 60 * 1000);
  server.on("request", async (req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const page = (status: number, html: string) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
      res.end(html);
    };
    if (req.method === "GET" && url.pathname === "/") return page(200, manifestForm(manifest, state, "the gate's GitHub App"));
    if (req.method !== "GET" || url.pathname !== "/created" || done) return page(404, "Not found.");
    done = true;
    try {
      // GitHub returns { code, state } as query parameters.
      const { code = "", state: back = "" } = Object.fromEntries(url.searchParams);
      const app = await convertGateApp({
        code,
        state: back,
        expectedState: state,
        fetch: globalThis.fetch as any,
        putSecret: async (secretId, value) => writeSecret(secretId, value, region),
      });
      mkdirSync(OUT_DIR, { recursive: true });
      writeFileSync(new URL("gate-app.json", OUT_DIR), JSON.stringify(app, null, 2) + "\n");
      const install = `${app.htmlUrl}/installations/new`;
      const never = repository.split("/")[1];
      page(200, `<!doctype html><meta charset="utf-8"><h1>App created</h1><p>Its private key is in Secrets Manager.</p>` +
        `<p>Next, <a href="${install}">install it</a>: choose <b>Only select repositories</b> and pick your product repositories. ` +
        `Never pick <b>${never}</b>.</p>`);
      console.log(`Created ${app.htmlUrl} (app ID ${app.id}). Its private key is in Secrets Manager; its client secret was not kept.`);
      console.log(`Next: install it at ${install} . Choose Only select repositories, pick your product repositories, never ${never}.`);
      clearTimeout(timer);
      resolve();
    } catch (e) {
      page(400, "<!doctype html><meta charset=\"utf-8\"><h1>Not created</h1><p>See the terminal.</p>");
      clearTimeout(timer);
      reject(e);
    }
  });
});

const start = `http://127.0.0.1:${port}/`;
console.log(`Opening ${start} . If no browser opens, open it yourself.`);
spawnSync(process.platform === "darwin" ? "open" : "xdg-open", [start], { stdio: "ignore" });
try {
  await finished;
} finally {
  server.close();
}
