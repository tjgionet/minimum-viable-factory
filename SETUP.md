# Setup manual

Everything the factory needs (keys, credentials, permissions), set up in order. Each step says whether you run a command or click something.

You run every step from your own computer, signed in to GitHub and AWS as an administrator. The scripts use those two sign-ins to do everything GitHub's and AWS's APIs allow. Agents never hold either sign-in (ADR-0004, ER-003).

Each step is marked with who does it:

- **SCRIPT**: you run one command.
- **YOU**: a click that GitHub or AWS only lets a person make.
- **AUTOMATIC**: happens on its own.

Every script first prints what it will change and changes nothing. Read the list, then run the same command again with `--apply`. Running a script twice is safe.

**Three rules** (the reasons are in ADR-0012 and ER-001)

1. Never create an AWS access key for the factory. Nothing in it uses one.
2. Never put a key or secret in the repository, in a GitHub secret, or in a chat. The scripts put each one where it belongs without showing it to you.
3. If a step fails, the script says why. Fix that, then run it again.

---

## 0. Before you start

- [ ] Node.js 22 or newer, the GitHub CLI (`gh`), the AWS CLI v2, and `git`
- [ ] Your SSH key is on your GitHub account: `ssh -T git@github.com` greets `tjgionet`. Git pulls and pushes with this key. If an older clone uses `https`, run `git remote set-url origin git@github.com:tjgionet/minimum-viable-factory.git`
- [ ] Clone the repository and open a terminal in it:

    ```sh
    git clone git@github.com:tjgionet/minimum-viable-factory.git
    cd minimum-viable-factory
    ```

- [ ] Signed in to GitHub as the repository's owner: `gh auth status` shows `tjgionet`. This is a separate sign-in from the SSH key: pull requests, workflow runs and the setup scripts need it. If `gh` calls the token invalid after a restart, unlock the desktop's login keyring first; if that does not help, run `gh auth login -h github.com`
- [ ] Signed in to AWS with your administrator role: `aws sts get-caller-identity` shows your account
- [ ] Choose the AWS region the factory will live in:

    ```sh
    export AWS_REGION=us-east-1   # or another region that offers the pinned Claude models
    ```

---

## 1. GitHub settings

**When:** after pull request 6 (the J-306 tests) is merged.

**1.1 YOU:** in the repository's settings, set the following. A script for this is planned, not built.

- fork pull requests need your approval
- the workflow token is read-only by default, and may open pull requests
- `main` is protected: no deletion, no force push, changes by pull request, with you and the gate allowed to merge
- release tags (`v*`) can be created only by you
- the `factory-agents` environment exists, limited to `main`

Check that nobody else has write access to the repository.

**Done when:** every line above is set.

---

## 2. Bedrock

**When:** any time after step 0.

**2.1 YOU:** in the Amazon Bedrock console, open a Claude model and submit Anthropic's one-time use form for your AWS account. A script for this is planned, not built.

**Done when:** `npm run infra:models` (step 3.2) lists the pinned models. After the form, Bedrock can take up to 15 minutes to allow the first call.

---

## 3. The agents' access to Bedrock

**When:** after job J-306 is merged.

**3.1 SCRIPT**

```sh
npm run infra:preflight
```

It reads the exact identity GitHub sends AWS for this repository and writes it into the trust policy. Expect something like `repo:tjgionet@14298783/minimum-viable-factory@1493830813:environment:factory-agents`. This repository uses GitHub's newer format with numeric IDs, which is why this step exists.

**3.2 SCRIPT**

First, find the pinned model ARNs in your account (read-only; the printed ARNs are what you pass as `--model-id`):

```sh
npm run infra:models -- --region us-east-1 --pin claude-opus-5-5
```

Then deploy:

```sh
npm run infra:deploy -- FactoryAgentAccess --email you@example.com --monthly-budget-usd 50 --region us-east-1 --model-id <pinned-model-arn> --apply
```

Use your email address and the monthly Bedrock spend that should trigger an alert. Pass one `--model-id` for each pinned Bedrock model or inference-profile ARN the agents may call. The script has no default; the owner supplies them. If you pass an inference profile, also pass the foundation-model ARN for each Region it routes to, or calls will be refused.

**3.3 YOU: Confirm two emails from AWS.** One is for the budget alert and one for the auth-failure alarm. Click **Confirm subscription** in each. Until you do, the alarms have nobody to tell.

**3.4 SCRIPT**

```sh
npm run infra:verify -- FactoryAgentAccess --region us-east-1
```

**AUTOMATIC:** it checks that the stack completed, and prints the failing resources and reasons if not. Checking the email subscriptions, model access, a test call through the role, and setting the repository variables (the role ARN, the region, and the pinned model IDs) are planned, not yet built. The variables are not secrets, and none of them grants access on its own.

**Done when:** it prints `Stack checks passed.`, and you have done the other checks by hand.

---

## 4. The console

**When:** after section 3.

**4.1 SCRIPT**

```sh
npm run infra:deploy -- FactoryConsole --region us-east-1 --model-id <pinned-model-arn> --front-reserved-concurrency 10 --apply
```

**AUTOMATIC:** it creates the two functions (`front`, the console's one public address, and `pusher`, which opens pull requests and has no address), the drafts table, and three secrets in AWS Secrets Manager. AWS generates the session signing key itself, so no person ever sees it.

**4.2 SCRIPT, then YOU: create the GitHub App**

```sh
npm run setup:github-app -- --apply
```

It opens your browser on a pre-filled GitHub App, installable only on your account. The app has two permissions, read and write on contents and on pull requests (GitHub adds read-only metadata); it has no actions or workflows permission, so nothing in the console can start a run. Its webhook is off and its sign-in callback points at the console. **YOU:** click **Create GitHub App**.

Run it after 4.1, because the app's sign-in callback is the console's address. Without `--apply` it only shows what it would create.

**AUTOMATIC:** the script receives the app's private key and client secret, and writes them straight into AWS Secrets Manager. They never touch your disk or screen. It prints the app's client ID, which is not secret, and the deploy command for 4.3b.

**4.3 YOU: Install the app.** The script opens the app's install page. Choose **Only select repositories**, select `minimum-viable-factory`, and click **Install**.

**4.3b SCRIPT: give front the console code**

Deploy again with the values the script printed: your GitHub user ID, the app's client ID, the repository, and the inference profile the chat calls (one of your `--model-id` values). Until then, front refuses every request.

```sh
npm run infra:deploy -- FactoryConsole <the 4.1 flags> --owner-id <id> --github-client-id <id> --repository <owner/name> --chat-model-id <arn> --github-app-id <id> --apply
```

Without `--github-app-id`, approving an outcome is refused. To show a product's status, add `--status-repository <owner/name> --required-checks integration --status-ref factory-state`; with `--every-project` too, the page has its two views and shows any project, that one first, and the chat spends from the chosen project's budget (J-181). Then, once, let the paid runs count what they spend in the same place (J-194); until this is set, none starts:

```sh
gh variable set FACTORY_CHAT_SPEND_ROLE_ARN --body "$(aws iam get-role --role-name factory-month-spend --query Role.Arn --output text)"
```

With `--email <address>` as well, AWS emails you once for each new decision that waits for you (J-179). **YOU:** click **Confirm subscription** in the email AWS sends first; until you do, the console lists what waits, and no email comes.

To redeploy later, run it again with the same values. If AWS answers `Access Denied` or `security token ... invalid`, your sign-in is old: run `aws login`, then try again.

**4.4 SCRIPT**

```sh
npm run infra:verify -- FactoryConsole --apply
```

**Done when:** it ends with `All checks passed.`, and you can sign in at the console's address, which the script prints.

---

## 5. The gate's access to product repositories

Each product the factory builds has its own repository (ADR-0022). The gate writes a product's jobs there, and merges them, through a GitHub App of its own, separate from the console's. Its private key is in AWS. Only the gate's role can read it, and only a gate job on `main` can assume that role.

**When:** after FactoryAgentAccess is deployed (section 3). FactoryGate uses the OIDC provider that stack creates.

**5.1 SCRIPT**

```sh
npm run infra:deploy -- FactoryGate --apply
```

**AUTOMATIC:** it creates the secret `factory-gate/github-app-private-key`, empty, and the role `factory-gate`. The role can read that secret and nothing else. The secret's own policy refuses every other reader.

**5.2 SCRIPT, then YOU: create the gate GitHub App**

```sh
npm run setup:gate-app -- --apply
```

**AUTOMATIC:** it creates the `factory-gate` environment, limited to `main`. Then it opens a page on this computer. Click **Continue to GitHub**, check the settings (contents and pull requests: write; checks: read; nothing else), and click **Create GitHub App**. The app's private key goes straight into Secrets Manager; its client secret is not kept.

**5.3 YOU: create a product repository, and install the app on it.** Start the project in the console, then use the link the factory manager's view shows. GitHub's page opens with the template repository chosen, so the new repository's `main` starts with the files in `product-template/`: its CI, whose checks the gate reads, its pinned packages, and its type check and browser test settings. Agents cannot change its workflows. (For a repository you created empty, `npm run setup:product -- --repository <owner>/<name> --apply` adds the same files. After a change to `product-template/`, run `npm run setup:template -- --apply`; CI on `main` fails until you do.) Then protect its `main` the way this repository's is protected. On the app's install page, choose **Only select repositories** and pick your product repositories. **Never install it on `minimum-viable-factory`.**

**5.4 YOU: protect the product's records branch.** The gate keeps each product's records (its evidence and the reviewer's challenges) on the branch `factory-state` of the product repository, and creates the branch itself the first time it records something. Before that, add a branch ruleset to the product repository: target the branch `factory-state`; restrict creations, updates and deletions, and block force pushes; add the gate app (and you) to the bypass list. Then only the gate can change it.

**5.5 SCRIPT**

```sh
npm run infra:verify -- FactoryGate
```

**Done when:** it prints `Stack checks passed.`, and the app's install page lists only product repositories.

---

## Where everything lives

| What | Where | Who can read it | Secret? |
|---|---|---|---|
| Your GitHub and AWS sign-ins | Your computer | You | Yes |
| Agents' AWS access | Issued per job by AWS through GitHub OIDC, expires within the hour | Agent jobs on `main` in `factory-agents` | Never stored |
| Agents' role ARN, region, model IDs | GitHub repository variables | Anyone who can see the repository | No |
| GitHub App client ID, your GitHub user ID | Console stack parameters | — | No |
| GitHub App private key | AWS Secrets Manager `factory-console/github-app-private-key` | Only the `pusher` function | Yes |
| GitHub App client secret | AWS Secrets Manager `factory-console/github-app-client-secret` | Only the `front` function, to complete sign-in | Yes |
| Session signing key | AWS Secrets Manager `factory-console/session-signing-key` | The `front` and `pusher` functions, to check sessions | Yes; no person ever sees it |
| Bedrock access for the console | The `front` function's IAM role | Only `front` | Never stored |
| Gate GitHub App private key | AWS Secrets Manager `factory-gate/github-app-private-key` | Only the `factory-gate` role, assumed by gate jobs on `main` | Yes |

Nothing secret is in GitHub. Everything secret is in AWS. Each GitHub App secret is readable by one function; the signing key is read by both, because both check sessions.

---

## Replacing or revoking access

| To | Run or do |
|---|---|
| Replace the GitHub App's private key and client secret | On the app's page, create a new key and client secret, put them in the console's secrets in AWS Secrets Manager, then delete the old ones. A script for this is planned, not built. |
| Sign everyone out of the console | `aws secretsmanager rotate-secret --secret-id factory-console/session-signing-key` |
| Cut the console off from GitHub at once | Uninstall the GitHub App from the repository |
| Cut the gate off from product repositories at once | Uninstall the gate GitHub App, or delete the `factory-gate` environment |
| Cut the agents off from Bedrock at once | Delete the `factory-agents` environment, or `aws cloudformation delete-stack --stack-name FactoryAgentAccess` |

---

## If something fails

1. **Read the email.** An auth failure triggers the alarm (ADR-0015). The email links to a saved CloudWatch query that shows the reason.
2. **Run the verify script for that stack.** It prints the failing resource and the cause, such as a mismatched GitHub identity, a model not yet allowed, or an unconfirmed email.
3. **A GitHub job can't get into AWS:** the saved query shows the refused login's subject (`userIdentity.userName`). Compare it with the subject preflight expects, and if they differ, run 3.1 and 3.2 again.
4. **The console refuses you:** each refusal is logged with a reason code (`no_session`, `session_expired`, `not_owner`, `bad_origin`, ...). Open the function's log group in CloudWatch and search for the code.
