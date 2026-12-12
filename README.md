# PATTY — Personal Agent Tracking for Treasure and Yield

AI-first personal finance manager. The primary interface is natural language through an **MCP server** — connect it to Claude or VS Code Copilot and talk to your finances directly. REST is a secondary surface.

**What's built:** transactions (expense/income/transfer), accounts, credit cards & bills, recurring rules, bulk import, auto-classification by merchant, sub-categories, and tags. Summaries group per currency; amounts are never converted implicitly.

**Local-first by design:** no database server, no containers, no cloud. Data lives in a single **encrypted libSQL (SQLite) file** on your machine; the encryption key is held in your OS keychain.

Stack: TypeScript · Fastify · zod · neverthrow · remeda · libSQL + Drizzle ORM.

---

## Install

PATTY needs **Node.js 26** (with npm 11+) on the machine, from [nodejs.org](https://nodejs.org/) or your version
manager (`node -v` checks it), until a standalone build exists.

Each client adds the [PATTY marketplace](https://github.com/RafaelFCarneiro/patty-marketplace), then installs `patty`
(the server and its two skills).

### Claude Code

```bash
claude plugin marketplace add RafaelFCarneiro/patty-marketplace
claude plugin install patty@patty
```

Inside a session, the same two steps are `/plugin marketplace add RafaelFCarneiro/patty-marketplace` and
`/plugin install patty@patty`.

### Claude Desktop

#### Cowork

1. Open **Customize → Plugins → Add marketplace**.
2. Enter `RafaelFCarneiro/patty-marketplace`.
3. Select **Install** on `patty`.

#### Code

Plugins installed from **Customize** (the Cowork steps above) also reach Code. Or, in a Code session:

```text
/plugin marketplace add RafaelFCarneiro/patty-marketplace
/plugin install patty@patty
```

> [!NOTE]
> **Chat** doesn't run a plugin's local MCP server. Connect it with `setup` instead: see
> [Other ways to connect](#other-ways-to-connect).

### Copilot CLI

```bash
copilot plugin marketplace add RafaelFCarneiro/patty-marketplace
copilot plugin install patty@patty
```

### VS Code

1. Add to your settings:

   ```json
   "chat.plugins.enabled": true,
   "chat.plugins.marketplaces": ["RafaelFCarneiro/patty-marketplace"]
   ```

2. Open **Agent Customizations → Browse**, pick `patty` and select **Install**.

### Codex

1. Add the marketplace:

   ```bash
   codex plugin marketplace add RafaelFCarneiro/patty-marketplace
   ```

2. In `codex`, type `/plugins`, open the **PATTY** tab, pick `patty` and install it.

> [!NOTE]
> **Already set PATTY up with `setup`?** Remove that setup first, or the client runs two PATTY servers and lists
> every tool twice. This removes only PATTY's own config entry and skills:
>
> ```bash
> npx @rfc0/patty@latest setup <client> --remove-config
> ```

## First start

Restart the client and ask anything about your money. The first time, PATTY opens a page in your browser and the
answer says: *"PATTY: let's create your login. A page opened in your browser: choose a username and a password there,
then ask me again."* On that page choose a username and a password (12+ characters, twice), keep "Connect" ticked (it names your client), pick read-only or read-and-write and how long (this session only, 24 hours, 7 days or 30 days), and
click **Create login and connect**. Then ask again: the call goes through. Log in to the dashboard (`/ui`) with the
same username and password.

A restart of the client signs in silently until the chosen duration ends (a "this session only" sign-in ends with the
session); list and revoke sign-ins at `/ui/access/tokens`. When a sign-in has ended, the answer holds a link and a
code: open it, log in, check the code and approve. Details: [`docs/auth.md`](docs/auth.md#signing-in-claude-stdio).
Then talk to your finances naturally: see [Sample usage](#sample-usage).

> **Updating:** the plugin and the config entries run `@rfc0/patty@latest`, so a restart of the client fetches the newest published version.

---

## Try the demo

See PATTY on sample data — no install of your own data, no login, nothing touches your real finances:

```bash
npx @rfc0/patty@latest demo
```

It seeds four months of sample finances (pick a data set with `--country br|us|mx|co`) and serves the dashboards on
`http://127.0.0.1:51738`. To talk to it from your AI client, run `npx @rfc0/patty@latest setup <client> --demo`
and ask for the **`tour`** prompt on the `patty-demo` server. Details in [`docs/demo.md`](docs/demo.md).

---

## Other ways to connect

Claude Desktop's chat, Google Antigravity and OpenCode, or a plugin client where plugins are turned off, connect
through a config file that `setup` writes (the first time it also creates the owner and offers to sign the client in;
safe to re-run):

```bash
npx @rfc0/patty@latest setup claude-desktop   # Claude Desktop chat
npx @rfc0/patty@latest setup antigravity      # Google Antigravity
npx @rfc0/patty@latest setup opencode         # OpenCode (JSONC-safe)
npx @rfc0/patty@latest setup <claude-code|copilot|vscode|codex> --config   # plugins turned off
npx @rfc0/patty@latest setup                  # every option
```

**From a terminal** (no browser on the machine, or you prefer it): `npx @rfc0/patty@latest auth setup` creates the
owner's login (the password twice, never echoed); on an upgrade from an earlier version it claims your existing data's
owner, and nothing is copied or lost. `npx @rfc0/patty@latest login` / `logout` sign a client in and out; for headless
clients set `PATTY_TOKEN`. Forgot the password: `npx @rfc0/patty@latest auth reset-password`. Details:
[`docs/auth.md`](docs/auth.md#first-setup). Scripted installs, paths per client and the details:
[`docs/mcp-clients.md`](docs/mcp-clients.md#config-files).

---

## Transports

| Mode | When | How |
|---|---|---|
| **stdio** (default) | A client launches PATTY directly — no port, no conflicts. | Client config points at `npx @rfc0/patty@latest` |
| **http** (`MCP_TRANSPORT=http`) | REST API, multi-client, or debugging via the Inspector. | `http://127.0.0.1:51737` (`/mcp`, `/api`) — `:3001` if run via `npm run dev` |

---

## Manual config and HTTP mode

Prefer the plugin or the `setup` command above. If you need to configure manually or use HTTP mode, see [`docs/mcp-clients.md`](docs/mcp-clients.md) for per-client JSON snippets, ChatGPT, Ollama, port details, and debugging.

**HTTP mode quick-start** — start the server explicitly, then connect by URL. Authentication is on: claim the owner first (`setup`/`auth setup`), log in at `/ui`, and send a [personal access token](docs/auth.md#personal-access-tokens) (`Authorization: Bearer ptk_…`) from your client — or, for development only, `PATTY_AUTH=disabled` (loopback only) turns the login off:

```bash
MCP_TRANSPORT=http npx @rfc0/patty@latest   # published package → :51737
MCP_TRANSPORT=http npm run dev                             # from source → :3001
```

VS Code `.vscode/mcp.json` (HTTP, published package):

```json
{ "servers": { "patty": { "type": "http", "url": "http://127.0.0.1:51737/mcp" } } }
```

> Use `127.0.0.1`, not `localhost` — VS Code resolves `localhost` to IPv6 `::1`. Running from source
> instead? Use port `3001` (this repo's `.vscode/mcp.json` already does).

---

## Docker

Run PATTY as a container instead of through npm: the dashboards (`/ui`), REST (`/api`) and the MCP endpoint (`/mcp`)
are served from one port, and your data lives in a Docker volume.

```bash
(umask 077; openssl rand -hex 32 > patty_db_key)   # the database encryption key, owner-only
sudo chown 1000 patty_db_key   # Linux only: the container's unprivileged user (uid 1000) must own it; skip on Docker Desktop
docker compose up -d --build      # builds from source; or drop --build to pull the published image
```

The published image `ghcr.io/rafaelfcarneiro/patty` is public: no login is needed to pull it. `:latest` moves only
when the owner approves a release (`docs/releasing.md`); a version tag such as `:1.2.3` is available as soon as it is built.

The first start prints a one-time **setup code** to the container log. Claim the instance with it:

```bash
docker compose logs patty      # find the code: XXXX-XXXX-XXXX-XXXX-XXXX
```

Open <http://127.0.0.1:51737/ui/setup>, enter the code, and choose a username and a password (12+ characters).
You're logged in; the code is single-use and a restart before you finish prints a fresh one.
The container requires a login for everything except `/api/health` — see [`docs/auth.md`](docs/auth.md).

Connect an MCP client or script with a **personal access token**: in the dashboard open the key icon in the sidebar
(`/ui/access/tokens`), create a token (read-only or read+write, with an expiry), copy it — it is shown once — and send it as
`Authorization: Bearer ptk_…` to `http://127.0.0.1:51737/mcp` (MCP) or `/api` (REST). Per-client setup:
[`docs/mcp-clients.md`](docs/mcp-clients.md#docker-container-http-on-12700151737); how tokens, scopes and revocation work:
[`docs/auth.md`](docs/auth.md#personal-access-tokens).

Already running PATTY through npm? Move its database and key into the container with `key export` (it asks an administrator's password and a confirmation) and `db export`:
[`docs/auth.md`](docs/auth.md#moving-an-npm-install-to-docker).

Sharing the instance with someone else? Admins invite them at `/ui/access/users` (or `npx @rfc0/patty@latest users invite <name>`): they get a one-time
link, choose their own password, and see only their own finances. See [`docs/auth.md`](docs/auth.md#users-roles-and-invitations).

- **Loopback only.** `compose.yaml` publishes `127.0.0.1:51737:51737`. The login protects the API, but the
  container speaks plain HTTP — publishing as `51737:51737` would send your password and session across the network
  in the clear. Keep the publish on loopback until TLS-terminating proxy support is documented.
- **One replica per volume.** SQLite and the in-process scheduler assume a single process; don't scale the service.
- **Backup = the volume *and* the key.** The database is encrypted; if you lose `patty_db_key` the data is
  unrecoverable. Back both up (and keep the key somewhere other than next to the volume backup).
- The image is multi-arch (`linux/amd64`, `linux/arm64`) and hardened in compose: non-root, read-only root filesystem
  (only `/data` and a `/tmp` tmpfs are writable), all capabilities dropped. The private package/image visibility is
  covered in [`docs/releasing.md`](docs/releasing.md#container-image-ghcr).

---

## Development (from source)

```bash
npm install
npm run dev          # stdio MCP server (reads stdin)
```

```bash
MCP_TRANSPORT=http npm run dev   # REST + MCP on http://127.0.0.1:3001
npm run mcp:inspect              # MCP Inspector → http://127.0.0.1:3001/mcp
```

Run `npx ntl` for an interactive, described list of all scripts. On first run (any mode) PATTY creates `~/.patty/patty.db` and generates the encryption key in your OS keychain.

---

## Sample usage

Once connected, talk to Claude naturally:

- **Log a transaction** — "Paguei 32,50 de Uber ontem"
- **Bulk import a statement** — "Here's my bank statement for May: [paste]"
- **Monthly summary** — "What did I spend in June? Break it down by category."
- **Tag and search** — "Tag last week's restaurant transactions as 'work-dinner', then show me everything tagged work-dinner this month."
- **Credit card bill** — "What's on my Itaú card bill for June? Mark it as paid."
- **Recurring rule** — "I pay R$59 for Spotify every month on the 10th. Set that up as a recurring expense."

---

## Testing

```bash
npm test                  # unit tests (vitest)
npm run test:integration  # MCP integration tests — in-process libSQL DB, no Docker required
npm run test:all          # both
```

Integration tests run against an ephemeral in-process libSQL database, exercise the full MCP tool suite, and never touch your real `<home directory>/.patty/patty.db`.

---

## Docs

| File | What it covers |
|---|---|
| [`docs/architecture.md`](docs/architecture.md) | System as built — relational schema, layer rules, invariants, conventions in this repo |
| [`docs/setup.md`](docs/setup.md) | Running from source: ports, key, sign-in in development, Docker |
| [`docs/demo.md`](docs/demo.md) | The demo: what it contains, the `tour` prompt, reset and remove |
| [`docs/mcp-tools.md`](docs/mcp-tools.md) | Full MCP tool contract: inputs, outputs, error codes, examples |
| [`docs/mcp-clients.md`](docs/mcp-clients.md) | Connecting to Claude, VS Code, ChatGPT, Ollama |
| [`docs/releasing.md`](docs/releasing.md) | Publishing, installing the private package, updating, ports |
| [`docs/canonical/`](docs/canonical/) | Agnostic principles: diplomatic architecture, functional core / imperative shell, code quality, code style |
| [`docs/adr/`](docs/adr/) | Architecture Decision Records |
| [`CLAUDE.md`](CLAUDE.md) | Agent and contributor conventions |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | How to contribute: issues, designs, the gate, PRs and reviews |
| [`docs/process/workflow.md`](docs/process/workflow.md) | The development loop: roles, review checks, when to stop |

---

## Contributing

Contributions are welcome. Start with [`CONTRIBUTING.md`](CONTRIBUTING.md): open an issue first, then follow the
gate and the review steps there.

---

## License

[Apache-2.0](LICENSE)
