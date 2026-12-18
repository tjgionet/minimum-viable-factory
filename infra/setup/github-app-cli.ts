// npm run setup:github-app -- [--name <app name>] [--region us-east-1] [--apply]
// Creates the console's GitHub App (SETUP.md 4.2): serves a page on this computer that posts the app's manifest to
// GitHub; the owner clicks Create; GitHub sends a one-time code back here; the code is exchanged for the app's
// private key and client secret, which go straight to Secrets Manager on the AWS CLI's standard input.
// Run after FactoryConsole is deployed, because sign-in must come back to its address. Dry run unless --apply.
// Writes only what is not secret (the app's ID, slug and client ID) to infra/out/github-app.json.
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { OUT_DIR, parseFlags, run } from "./cli.ts";
import { appManifest, convert, manifestForm, putSecretCommand } from "./github-app.ts";

const flags = parseFlags(process.argv.slice(2));
const region = flags.one("region") ?? process.env["AWS_REGION"] ?? process.env["AWS_DEFAULT_REGION"];
if (!region) throw new Error("no region: pass --region or set AWS_REGION");
const apply = flags.has("apply");

const repository = run("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
const owner = repository.split("/")[0]!;
const ownerId = run("gh", ["api", "user", "--jq", ".id"]);
const name = flags.one("name") ?? `factory-console-${owner}`.toLowerCase().slice(0, 34);
const consoleUrl = run("aws", [
  "cloudformation", "describe-stacks", "--stack-name", "FactoryConsole", "--region", region,
  "--query", "Stacks[0].Outputs[?OutputKey=='ConsoleUrl'].OutputValue | [0]", "--output", "text",
]);
if (!consoleUrl.startsWith("https://")) throw new Error("FactoryConsole has no ConsoleUrl output. Deploy it first: npm run infra:deploy -- FactoryConsole ...");

const putSecret = async (secretId: string, value: string) => {
  const r = spawnSync("aws", putSecretCommand(secretId, region), { input: value, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  if (r.error) throw new Error(`aws could not run: ${r.error.message}`);
  if (r.status !== 0) throw new Error((r.stderr || "aws failed").trim());
};

const state = randomBytes(32).toString("base64url");
const returned = (q: URLSearchParams) => {
  const { code = "", state: back = "" } = Object.fromEntries(q);
  return { code, state: back };
};
const server = createServer();
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = (server.address() as { port: number }).port;
const redirectUrl = `http://127.0.0.1:${port}/created`;
const manifest = appManifest({ name, consoleUrl, homepage: `https://github.com/${repository}`, redirectUrl });

console.log(`Repository ${repository}, owner ID ${ownerId}, console ${consoleUrl}`);
console.log(`App "${name}": permissions ${JSON.stringify(manifest.default_permissions)}, sign-in callback ${manifest.callback_urls[0]}, no webhook, private.`);
if (!apply) {
  server.close();
  console.log("Dry run: nothing created. Re-run with --apply to open GitHub and create the app.");
  process.exit(0);
}

let done = false;
const finished = new Promise<void>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("No answer from GitHub within 15 minutes; nothing was written. Run the script again.")), 15 * 60 * 1000);
  server.on("request", async (req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const page = (status: number, html: string) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
      res.end(html);
    };
    if (req.method === "GET" && url.pathname === "/") return page(200, manifestForm(manifest, state));
    if (req.method !== "GET" || url.pathname !== "/created" || done) return page(404, "Not found.");
    done = true;
    try {
      const app = await convert({
        // GitHub returns { code, state } as query parameters.
        ...returned(url.searchParams),
        expectedState: state,
        fetch: globalThis.fetch as any,
        putSecret,
      });
      mkdirSync(OUT_DIR, { recursive: true });
      writeFileSync(new URL("github-app.json", OUT_DIR), JSON.stringify(app, null, 2) + "\n");
      const install = `${app.htmlUrl}/installations/new`;
      page(200, `<!doctype html><meta charset="utf-8"><h1>App created</h1><p>Its private key and client secret are in Secrets Manager.</p>` +
        `<p>Next, <a href="${install}">install it</a>: choose <b>Only select repositories</b> and pick <b>${repository.split("/")[1]}</b>.</p>`);
      console.log(`Created ${app.htmlUrl} (app ID ${app.id}, client ID ${app.clientId}). Its private key and client secret are in Secrets Manager.`);
      console.log(`Next: install it at ${install} (Only select repositories: ${repository.split("/")[1]}).`);
      console.log("Then deploy front with the console code:");
      console.log(`  npm run infra:deploy -- FactoryConsole <your --model-id and concurrency flags> --owner-id ${ownerId} --github-client-id ${app.clientId} --repository ${repository} --chat-model-id <the inference profile ARN> --apply`);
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
