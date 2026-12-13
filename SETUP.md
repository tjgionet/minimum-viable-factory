# Setup manual

Every key, credential, and permission the factory needs, set up in order, one action per step.

Each step is marked with who does it:

- **YOU**: needs your own GitHub or AWS admin sign-in. By design no agent holds these (ADR-0004, ER-003), so these steps stay yours.
- **SCRIPT**: you run one command; the script does the work and tells you if anything is wrong.
- **AUTOMATIC**: happens on its own. Nothing to do.

Some parts depend on code the build jobs write first. Each part says when to do it.

**Rules for the whole manual**

1. Never create an AWS access key for the factory. Nothing in it uses one.
2. Never put an AWS key, a GitHub App key, or a client secret in the repository, in a GitHub secret, or in a chat.
3. Your own AWS sign-in is through AWS IAM Identity Center (single sign-on), not an access key.

---

## What you need

- [ ] A GitHub account that owns `tjgionet/minimum-viable-factory`
- [ ] An AWS account where you are an administrator
- [ ] On your computer: Node.js (LTS), the AWS CLI v2, the AWS CDK CLI (`npm install -g aws-cdk`), and the GitHub CLI (`gh`)
- [ ] About 30 minutes for parts A and B

---

## Part A: GitHub settings

**When:** after you merge the spec's pull request. **Where:** github.com → the repository → **Settings**.

**A1. YOU: Fork pull requests need your approval**
Settings → Actions → General → *Approval for running fork pull request workflows from contributors* → **Require approval for all external contributors** → Save.

**A2. YOU: The workflow token is read-only by default**
Settings → Actions → General → *Workflow permissions* → **Read repository contents and packages permissions** → tick **Allow GitHub Actions to create and approve pull requests** (the product owner's proposals arrive as pull requests) → Save.

**A3. YOU: Protect `main`**
Settings → Rules → Rulesets → **New branch ruleset** → name `main` → Enforcement **Active** → Target `main` → tick **Restrict deletions**, **Block force pushes**, and **Require a pull request before merging**. Under *Bypass list* add **Repository admin** and **GitHub Actions**, so you and the gate can merge proven work → Create.

**A4. YOU: Protect release tags**
Rulesets → **New tag ruleset** → name `releases` → Target pattern `v*` → tick **Restrict creations**, **Restrict updates**, and **Restrict deletions** → Bypass list: **Repository admin** → Create.

**A5. YOU: No other collaborators**
Settings → Collaborators → confirm nobody else has write access.

**A6. YOU: Create the agents' environment**
Settings → Environments → **New environment** → name exactly `factory-agents` → *Deployment branches and tags* → **Selected branches and tags** → add `main` → Save. Only jobs in this environment can reach Bedrock (ADR-0012).

**Done when:** all six are set. Nothing else on GitHub is needed until Part D.

---

## Part B: AWS account, one time

**When:** any time before Part C.

**B1. YOU: Sign in to AWS the right way**
Set up IAM Identity Center for your account if it isn't already, give yourself the *AdministratorAccess* permission set, then on your computer:

```sh
aws configure sso          # name the profile: mvf
aws sso login --profile mvf
export AWS_PROFILE=mvf
```

**B2. YOU: Pick one region**
Pick the region the factory will live in, and check that the Amazon Bedrock model catalog there lists the Claude models the spec pins. Use this region for everything below.

```sh
export AWS_REGION=us-east-1   # or the region you picked
```

**B3. YOU: Submit Anthropic's first-time-use form**
Bedrock console → **Model catalog** → choose any Anthropic Claude model → **Submit use case details**. Describe the use (for example, "an owner-run software factory that builds TypeScript projects") and give a website URL; the repository's URL works. Access is granted once it's accepted.

**B4. SCRIPT: Prepare the account for CDK**

```sh
cdk bootstrap aws://$(aws sts get-caller-identity --query Account --output text)/$AWS_REGION
```

**Done when:** `aws sts get-caller-identity` shows your account, and the bootstrap finishes with no error.

---

## Part C: The agents' access to Bedrock

**When:** when job J-306 is merged (it writes the `FactoryAgentAccess` stack and the two scripts below).

**C1. SCRIPT: Preflight.** It reads the exact identity GitHub sends AWS for this repository and writes it into the trust policy. This repository uses GitHub's newer identity format, with numeric IDs, so this step matters.

```sh
npm ci --ignore-scripts
npm run infra:preflight
```

It prints the subject it will trust. Expect something like `repo:tjgionet@14298783/minimum-viable-factory@1493830813:environment:factory-agents`. If it cannot tell the format, it stops and says why.

**C2. SCRIPT: Deploy**

```sh
npx cdk deploy FactoryAgentAccess --parameters BudgetEmail=you@example.com --parameters MonthlyBudgetUsd=50
```

Use your email address and the monthly Bedrock amount that should trigger an alert. Read the list of permissions CDK shows you, then type `y`.

**C3. YOU: Confirm two emails from AWS.** One is for the budget alert and one is for the auth-failure alarm. Click **Confirm subscription** in each. Until you do, the alarms have nobody to tell.

**C4. SCRIPT: Verify**

```sh
npm run infra:verify -- FactoryAgentAccess
```

It checks every resource, the email subscriptions, and model access, makes one test call through the role, and prints the exact cause of any failure. At the end it prints the `gh variable set ...` commands for the role ARN, region, and pinned model IDs.

**C5. YOU: Paste the commands the verify script printed.** These are repository variables, not secrets: none of them grants access on its own.

**Done when:** the verify script ends with `All checks passed`.

---

## Part D: The console

**When:** when job J-700 is merged (it writes the `FactoryConsole` stack).

**D1. YOU: Create the GitHub App**
github.com → your profile → **Settings** → **Developer settings** → **GitHub Apps** → **New GitHub App**:

| Field | Value |
|---|---|
| Name | `mvf-console-tjgionet` (it must be unique on GitHub) |
| Homepage URL | the repository's URL |
| Callback URL | leave for now; set in D5 |
| Expire user authorization tokens | ticked |
| Webhook → Active | **unticked** |
| Repository permissions | **Contents: Read and write**, **Pull requests: Read and write**. Metadata becomes Read-only automatically. Everything else: No access. |
| Where can this be installed | **Only on this account** |

Create it, then note the **Client ID** shown at the top. It isn't secret.

**D2. YOU: Install it on one repository only**
The app's page → **Install App** → your account → **Only select repositories** → `minimum-viable-factory` → Install.

**D3. SCRIPT: Deploy the console stack**

```sh
npx cdk deploy FactoryConsole --parameters GitHubClientId=<client ID from D1> --parameters OwnerGitHubId=14298783
```

It creates the three functions, the drafts table, and three secrets in AWS Secrets Manager:

- `mvf/session-signing-key`: created with a random value by AWS. **AUTOMATIC:** no person ever sees it.
- `mvf/github-app-private-key`: empty until D4.
- `mvf/github-app-client-secret`: empty until D4.

It prints the three function URLs.

**D4. YOU: Put the two GitHub App keys into AWS, then delete your copies**
On the app's page: **Generate a new client secret** (copy it), and **Generate a private key** (a `.pem` file downloads). Then:

```sh
read -s CS && aws secretsmanager put-secret-value --secret-id mvf/github-app-client-secret --secret-string "$CS"; unset CS
aws secretsmanager put-secret-value --secret-id mvf/github-app-private-key --secret-string file://path/to/downloaded-key.pem
rm path/to/downloaded-key.pem
```

`read -s` keeps the client secret out of your screen and shell history; paste it and press Enter. Afterwards, empty the trash if the `.pem` went there.

**D5. YOU: Set the app's callback URL**
GitHub App settings → **Callback URL** → the `session` function URL that D3 printed, plus `/callback` → Save.

**D6. YOU: Turn on GitHub Pages**
Repository → Settings → Pages → *Source* **GitHub Actions**. The console publishes itself on the next push to `main`.

**D7. SCRIPT: Verify**

```sh
npm run infra:verify -- FactoryConsole
```

**Done when:** it passes, and you can sign in to the console's Pages address and see the factory's status.

---

## Where everything lives

| What | Where | Who can read it | Secret? |
|---|---|---|---|
| Your AWS sign-in | Your computer, via IAM Identity Center | You | Yes, and short-lived |
| Agents' AWS access | Issued per job by AWS through GitHub OIDC, expires within the hour | Agent jobs on `main` in `factory-agents` | Never stored |
| Agents' role ARN, region, model IDs | GitHub repository variables | Anyone who can see the repo | No |
| GitHub App client ID, your GitHub user ID | `FactoryConsole` stack parameters | — | No |
| GitHub App private key | AWS Secrets Manager `mvf/github-app-private-key` | Only the `pusher` function | Yes |
| GitHub App client secret | AWS Secrets Manager `mvf/github-app-client-secret` | Only the `session` function | Yes |
| Session signing key | AWS Secrets Manager `mvf/session-signing-key` | Only the `session` function | Yes, and no person ever sees it |
| Bedrock access for the console | The `chat` function's IAM role | Only `chat` | Never stored |

Nothing secret is in GitHub. Everything secret is in AWS, readable by one function each.

---

## Replacing or revoking a key

| To | Do |
|---|---|
| Replace the GitHub App private key | Generate a new one on the app's page, run the D4 `put-secret-value` line for it, then delete the old key on the app's page. |
| Replace the client secret | Generate a new one, run the D4 `read -s` line, then delete the old one on the app's page. |
| Sign everyone out of the console | `aws secretsmanager rotate-secret --secret-id mvf/session-signing-key` |
| Cut the console off from GitHub at once | Uninstall the GitHub App from the repository. |
| Cut the agents off from Bedrock at once | Delete the `factory-agents` environment, or run `npx cdk destroy FactoryAgentAccess`. |

---

## If something fails

1. **Read the email.** An auth failure triggers the alarm (ADR-0015). The email links to a saved CloudWatch Logs Insights query that shows the reason.
2. **A GitHub job can't get into AWS** (`Not authorized to perform sts:AssumeRoleWithWebIdentity`): compare the subject GitHub sent with the one trusted:

    ```sh
    aws cloudtrail lookup-events --lookup-attributes AttributeKey=EventName,AttributeValue=AssumeRoleWithWebIdentity --max-results 5
    ```

    The `userName` in each event is the subject GitHub actually sent. If it differs from what the preflight script printed, run C1 and C2 again.
3. **Bedrock says the use case hasn't been submitted:** do B3. If you just did, wait about 15 minutes and try again.
4. **A deploy failed:** run the verify script for that stack. It prints the failing resource and the reason from the stack's events.
5. **The console refuses you:** each refusal is logged with a reason code (`no_session`, `session_expired`, `not_owner`, `bad_origin`, ...). Open the function's log group in CloudWatch and search for the code.
