# Connecting PATTY's MCP to AI clients

PATTY runs as a **stdio MCP server** by default — the client launches it as a subprocess and speaks JSON-RPC over stdin/stdout. No port, no URL, no bridge needed for chat itself. This is the recommended path for all local MCP clients.

Alongside that, the **HTTP sidecar** (`/api` + `/ui` dashboards) starts automatically by default — the dashboard experience is a core feature, not something you have to opt into. Set `PATTY_HTTP=false` to disable it and stay stdio-only with zero ports bound. See "HTTP sidecar (alongside stdio)" below. Separately, `MCP_TRANSPORT=http` switches the *transport itself* to HTTP, for multi-client access, REST consumers, or debugging — see the HTTP sections below. Tool contract: `docs/mcp-tools.md`.

---

## Install as a plugin

Claude Code, GitHub Copilot CLI, VS Code and Codex install PATTY as a **plugin** from the PATTY marketplace,
[`RafaelFCarneiro/patty-marketplace`](https://github.com/RafaelFCarneiro/patty-marketplace) (marketplace `patty`,
plugin `patty`, install id `patty@patty`). The plugin carries the `patty` MCP server (`npx -y @rfc0/patty@latest`, so
sign-in, key and data are the same as a config entry's) and the two pointer skills. The client installs, updates and
removes it. `setup` prints the commands for your client and writes nothing:

```bash
npx @rfc0/patty@latest setup <claude-code|copilot|vscode|codex>
```

| Client | Commands |
|---|---|
| Claude Code | `claude plugin marketplace add RafaelFCarneiro/patty-marketplace`, then `claude plugin install patty@patty` |
| GitHub Copilot CLI | `copilot plugin marketplace add RafaelFCarneiro/patty-marketplace`, then `copilot plugin install patty@patty` |
| VS Code | open `vscode://chat-plugin/install?source=RafaelFCarneiro%2Fpatty-marketplace&plugin=patty` (it asks to confirm) |
| OpenAI Codex | `codex plugin marketplace add RafaelFCarneiro/patty-marketplace`, then in Codex: `/plugins` → **PATTY** → `patty` → **Install plugin** |

In Claude Code a plugin's server and skills are namespaced under the plugin, so a tool permission rule written for the
old `patty` config entry needs the plugin's name.

**One copy only.** If the client still has PATTY's own config entry or skill pointers from an earlier `setup`, the
output says so: the client would run PATTY twice and show every tool twice. `setup <client> --remove-config` takes out
only PATTY's own: the `patty` entry exactly as `setup` writes it (with no `env`, or only a valid `PATTY_PROFILE`) and
the pointers that carry the `patty:skill-pointer` marker. A `patty` entry `setup` did not write (an HTTP one, another
command, any entry in Codex's `config.toml`) is reported and left for you to remove. In Claude Code that includes an
entry `claude mcp add` wrote to `~/.claude.json` (user scope, or this project's): `setup` names
`claude mcp remove patty --scope user` (or `--scope local`) for it.

**PATTY's tools missing?** The server did not start, usually because Node.js is missing or older than 26 (`node -v`):
install Node.js 26 LTS from [nodejs.org](https://nodejs.org), fully quit and reopen the client. The plugin's skills
tell the agent the same.

**Plugins turned off** (by you or your organization)? Add `--config` and `setup` writes the config file as below.
`--profile` needs `--config`, since a profile lives in the entry's `env`.

## Config files

`setup` writes or merges the client's config file for the clients without a plugin, and for a plugin client with
`--config`. It merges idempotently: safe to re-run, existing keys are preserved.

```bash
npx @rfc0/patty@latest setup <tool>
```

| Tool argument | Client | Config file written |
|---|---|---|
| `claude-desktop` | Claude Desktop | OS-specific path (see below) |
| `antigravity` | Google Antigravity (2.0, CLI, IDE) | `~/.gemini/config/mcp_config.json` |
| `opencode` | OpenCode | `~/.config/opencode/opencode.jsonc` (under `$XDG_CONFIG_HOME` when set to an absolute path) if it exists, else `opencode.json` (created if neither does) |
| `claude-code --config` | Claude Code CLI | `~/.claude/mcp.json`, and the skill pointers in `~/.claude/skills` |
| `copilot --config` | GitHub Copilot CLI | `~/.copilot/mcp-config.json` (under `$COPILOT_HOME` when set) |
| `vscode --config` | VS Code | `.vscode/mcp.json` in current directory |
| `codex --config` | OpenAI Codex | prints the snippet to paste manually |

Claude Desktop's chat doesn't run a plugin's local MCP server, OpenCode has no plugin format, and Antigravity's
marketplace command takes only its official catalog, so those three stay on config files.

Run without arguments for usage and paths:

```bash
npx @rfc0/patty@latest setup
```

The first time, `setup` asks you to enter the owner's e-mail and choose a password (the password twice, never echoed;
12+ characters) before it writes the config; afterwards it says who the owner is and carries on. Then it offers to
**sign that client in now** (a browser approval). It is safe to re-run: it skips the login step once the owner is
claimed and merges idempotently, preserving any existing config keys. With no terminal and no `--password-stdin` it
stops with instructions *before* writing any config. Scripted installs: `printf %s "$PASSWORD" | npx @rfc0/patty@latest
setup claude-code --config --username ana@example.com --password-stdin`.

If the target config file exists but is empty/invalid (or has a non-object JSON root), `setup` recovers automatically
by replacing that root with a valid object. OpenCode's file is the exception: one that is not valid JSON/JSONC, has a
non-object root or is still in the V1 layout is refused and left untouched (see OpenCode below).

> **Always use `@latest`.** `npx` with no version prefers an *installed* copy over the registry's, so a stale global
> install can run an old build. Every command here is pinned; check for a stale global copy with
> `npm ls -g @rfc0/patty`. An older build also refuses to run against a database a newer one has migrated, and says
> how to update.

---

## Direct stdio (recommended — default)

The client spawns PATTY directly. No server to start separately; no port conflicts.

### What you see on the first call (signing in)

PATTY requires a login, and a stdio session signs in too. Tool, resource and prompt **lists** work before you sign in,
so the client can show the server.

**The first time** (no login yet), the first tool call opens a page in your browser and answers:

> PATTY: let's create your login. A page opened in your browser: enter your e-mail and choose a password there, then ask
> me again.

On the page, enter your e-mail and choose a password (twice), keep "Connect Claude Desktop (code ABCD-EFGH)" (your client's name) ticked, choose
read-only or read-and-write and **how long**, and click **Create login and connect**. Ask again: the call goes through.

**Later**, when no sign-in is saved for this client, the first tool call answers with an ordinary error that holds a
link and a code:

> PATTY: not signed in. Open http://127.0.0.1:51737/ui/connect?code=ABCD-EFGH and confirm the code ABCD-EFGH.

Open the link (log in first if asked), check the code matches, choose read-only or read-and-write and **how long** —
this session only (worded after the client, e.g. "This Claude Desktop session only"), 24 hours (the default), 7 days or
30 days — and approve. Claude's next call goes through, and a restart of the client needs no new approval while a
**saved** sign-in (24 hours, 7 days, 30 days) is still valid and not revoked (`/ui/access/tokens`); "this session
only" lives in memory, ends with the process, and asks again on the next start.

**From a terminal** (the fallback when no page can be opened: no display, `PATTY_HTTP=false` or `PUBLIC_URL` set, in
which case the answer says which command to run): `npx @rfc0/patty@latest auth setup` creates the login, and
`npx @rfc0/patty@latest login` / `logout` sign a client in and out; `setup <client>` (config-file clients) does both.
Details: [`auth.md`](auth.md#signing-in-claude-stdio).

PATTY takes **no arguments** when a client runs it as a server: the `args` of a client config are only `-y` and the package spec (`@rfc0/patty@latest`). Any argument after that is treated as a CLI command (`setup`, `auth`, `login`, `logout`, `help`), and an unknown one prints the usage and exits non-zero instead of starting a server.

Two optional variables go in the client's `env`:

| Variable | Use |
|---|---|
| `PATTY_PROFILE` | Names the saved sign-in (default `default`). Give two client configs two profiles and each signs in separately. `setup <client> --profile work` writes it for you. |
| `PATTY_TOKEN` | A [personal access token](auth.md#personal-access-tokens) to sign in with instead of the browser — for headless use or a client that must never prompt. If it is set and invalid the server says so; it never falls back to a saved sign-in. |

```json
"mcpServers": {
  "patty": {
    "command": "npx",
    "args": ["-y", "@rfc0/patty@latest"],
    "env": { "PATTY_PROFILE": "work" }
  }
}
```

With `PATTY_HTTP=false` there is no dashboard to open, so the message says to use `login` or `PATTY_TOKEN` instead. The saved sign-in lives in your OS keychain (never in the config file).

### Claude Desktop ✅

In `~/Library/Application Support/Claude/claude_desktop_config.json`, add a top-level `mcpServers` key (newer builds keep app preferences in the same file — don't remove them):

```json
"mcpServers": {
  "patty": {
    "command": "npx",
    "args": ["-y", "@rfc0/patty@latest"]
  }
}
```

Fully quit (Cmd+Q) and reopen after editing. New tools require a new chat (tool list is cached per conversation).

### VS Code ✅

This is the config-file route (`setup vscode --config` writes it); the plugin is above.
`setup copilot` is GitHub Copilot CLI, which does not read `.vscode/mcp.json`.

Commit `.vscode/mcp.json` at the repo root (note the root key is `servers`, not `mcpServers`):

```json
{
  "servers": {
    "patty": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@rfc0/patty@latest"]
    }
  }
}
```

MCP tools only appear in **Agent** mode (not Ask/Edit). After config changes: command palette → `MCP: List Servers` → restart patty.

### GitHub Copilot CLI ✅

This is the config-file route (`setup copilot --config`); the plugin is above. It writes Copilot CLI's own
`~/.copilot/mcp-config.json` (under `$COPILOT_HOME` when set), and `setup copilot --remove-config` takes out only that
entry:

```json
{
  "mcpServers": {
    "patty": { "type": "local", "command": "npx", "args": ["-y", "@rfc0/patty@latest"], "tools": ["*"] }
  }
}
```

Start a new Copilot CLI session to load it.

### Claude Code (CLI) ✅

This is the config-file route (`setup claude-code --config` writes `~/.claude/mcp.json` with the same
`command`/`args` shape as VS Code above); the plugin is above.

By hand, Claude Code's own command works too; it writes `~/.claude.json`, not `~/.claude/mcp.json`:

```bash
claude mcp add patty -- npx -y @rfc0/patty@latest
```

`setup` never edits `~/.claude.json`: once the plugin is in, take that entry out with `claude mcp remove patty --scope user`
(`--scope local` for one added in this project only).

`npx @rfc0/patty@latest setup claude-code --config` also installs two short skills,
`~/.claude/skills/patty-dashboard/` and `~/.claude/skills/patty-tour/` (the plugin carries the same two). Each is a
pointer: it tells the agent to call `get_dashboard_guide` or `get_workflow({ name: "tour" })`, so the guide always
matches the server, plus one shared section, "If PATTY's tools aren't available", for when the server did not start. A file is written only when absent or when it
is PATTY's own earlier copy (it carries a `patty:skill-pointer` marker); one of yours is left alone.
`npx @rfc0/patty@latest setup claude-code --remove-skills` takes out only PATTY's own files and leaves the MCP entry.

### Google Antigravity (2.0, CLI, IDE) ✅

Global config at `~/.gemini/config/mcp_config.json` (or workspace-scoped at `.agents/mcp_config.json`):

```json
{
  "mcpServers": {
    "patty": {
      "command": "npx",
      "args": ["-y", "@rfc0/patty@latest"]
    }
  }
}
```

Antigravity 2.0: Settings → Customizations → Installed MCP Servers → reload.
Antigravity CLI: type `/mcp` at the prompt to open the MCP Manager and reload.
Antigravity IDE: click `...` in the agent panel → MCP Servers → Manage → View raw config.

---

### OpenCode ✅

```bash
npx @rfc0/patty@latest setup opencode
```

OpenCode's global config is `~/.config/opencode/opencode.jsonc` (preferred when it exists) or `opencode.json`, and may
hold comments and trailing commas. `setup` edits it **in place** with a JSONC-aware editor, so your comments, other
keys and formatting stay; it adds `mcp.servers.patty` (replacing a previous one):

```jsonc
{ "mcp": { "servers": { "patty": { "type": "local", "command": ["npx", "-y", "@rfc0/patty@latest"] } } } }
```

Environment variables go under `environment` (OpenCode's name for `env`), e.g. `--profile work` adds
`"environment": { "PATTY_PROFILE": "work" }`. A file that is not valid JSON/JSONC, whose root is not an object, or that
is still in OpenCode's V1 layout (servers directly under `mcp`, no `mcp.servers`) is **refused and left untouched**
— migrate it first ("Migrate from V1" in OpenCode's [MCP servers docs](https://opencode.ai/docs/mcp-servers)).

Verify with `opencode mcp list` (or `/mcps` inside OpenCode).

**Demo:** `setup opencode --demo` adds a second entry, `mcp.servers.patty-demo`, with the demo `environment`
(`DB_PATH`, `PORT`, `PATTY_DEMO`) and never touches `patty`; `setup opencode --remove-demo` removes only it.

## Clients that only receive tools

Some setups forward a server's **tools only**: a remote agent behind a bridge, for one. Prompts, resources and
installed skills never arrive. PATTY makes everything it offers beyond tools reachable through a tool:

| Instead of | Call |
|---|---|
| the prompts (`monthly_review`, `budget_checkup`, `import_statement`, `refresh_quotes`, `tour`) | `get_workflow({ name, … })`; with no `name`, the list |
| `patty://openapi` | `get_api_contract` (the index), then `get_api_contract({ path })` per route |
| the `dashboard-building` skill | `get_dashboard_guide` |
| `patty://categories`, `accounts`, `tags`, `credit-cards`, `exchange-rates`, `assets`, `currencies`, `merchants/top` | `list_categories`, `list_accounts`, `list_tags`, `list_credit_cards`, `list_exchange_rates`, `list_assets`, `list_currencies`, `list_top_merchants` |

A dashboard can be built from such a session: `get_dashboard_guide`, `get_api_contract`, `save_dashboard`. The holdings
have REST reads for it (`/api/portfolio`, `/api/assets`, `/api/investment-events`) and REST writes (`POST
/api/investment-events/{open,buy,sell,split}`, `POST /api/dividends`, `PATCH` and `DELETE /api/investment-events/:id`,
`POST /api/assets`, `PATCH`/`DELETE /api/assets/:asset`, `POST /api/asset-prices/bulk`, `DELETE
/api/assets/:asset/prices/:asOf`).

**Skills in a Claude account (Desktop, claude.ai, Cowork).** `setup` cannot reach an account's skills. To get the same
pointers there, add `skills/dashboard-building/SKILL.md` and `skills/patty-tour/SKILL.md` from the package (or the
repository) in the account's skills settings, as custom skills. Each is a few lines that call the tool above, so they
never go stale; the MCP server must be connected for them to work.

## HTTP sidecar (alongside stdio)

Keep `MCP_TRANSPORT=stdio` (the default — no change to your client config); the HTTP server (`/api` + `/ui`)
starts automatically alongside it on `PORT` (default `51737` for the published package; `npm run dev` pins
`3001` instead — a deliberately uncommon port for the published default, see
[`docs/architecture.md`](../docs/architecture.md#http-sidecar-adr-013-decision-7)). No extra flag needed:

```bash
# from source → :3001
npm run dev

# or from the published package → :51737
npx @rfc0/patty@latest
```

Set `PATTY_HTTP=false` if you want stdio-only with nothing bound at all.

**If the dashboards don't open**, ask your AI, once you are signed in: `get_status` says whether PATTY's web page is
open and, if not, why. When the port is taken by another PATTY or program, PATTY keeps trying and opens the page as soon
as the port is free, with no restart; if that other program is another PATTY, the dashboards may already be open there.
A program that isn't PATTY and keeps the port blocks the page until it lets go, or you change `PORT` and restart. With
the [background service](setup.md#run-as-a-background-service) installed with that port as its main or proxy port (or
its manifest unreadable), PATTY leaves the port to the service; if the dashboards don't open then, the service may not be running.
**stdio MCP keeps working** throughout.

The sidecar binds `127.0.0.1` by default (`HOST` overrides it, e.g. `0.0.0.0` inside a container whose port is published on host loopback only) — never the LAN unless you override it. With the default bind it is
not reachable from other devices on your network, only from this machine (and it needs a login unless `PATTY_AUTH=disabled`); setting `HOST` to a wildcard (`0.0.0.0`/`::`) outside a loopback-only port publish exposes it to the whole network. Use `127.0.0.1` in the URL, not
`localhost` — some resolvers prefer IPv6 (`::1`), which this server does not bind.

## Multiple clients at once (dogfooding)

Stdio servers are spawned **per client connection**: running Desktop and Cowork/Code together, or
reconnecting a client without its first server exiting, means two `patty` processes hold two separate
connections to the same `patty.db` file. PATTY makes this graceful rather than fatal — WAL mode
one write at a time per process, and no lock wait inside SQLite mean a contended writer pauses asynchronously for up
to about two seconds while another process holds the lock, so the server never freezes. A write that outlasts the
pauses fails as `conflict` and can be repeated — but it is still two writers on one file. For heavy multi-client use, prefer the single shared **HTTP transport** below instead: one process, one
connection, no cross-process contention at all.

## HTTP transport (opt-in, `MCP_TRANSPORT=http`)

Start the server explicitly before connecting:

```bash
# from source → :3001
MCP_TRANSPORT=http npm run dev

# or from the published package → :51737
MCP_TRANSPORT=http npx @rfc0/patty@latest
```

This serves streamable HTTP MCP at `http://127.0.0.1:51737/mcp` (stateless, published package —
`:3001` from source) **and** the REST API at `/api`.

### Claude Desktop (HTTP mode) ✅ (with bridge)

Desktop only launches stdio servers, so the HTTP endpoint is bridged with `mcp-remote`. In `claude_desktop_config.json`:

```json
"mcpServers": {
  "patty": {
    "command": "npx",
    "args": ["-y", "mcp-remote@latest", "http://127.0.0.1:51737/mcp", "--transport", "http-only"]
  }
}
```

Running from source instead? Use port `3001`.

### VS Code (HTTP mode) ✅

Native HTTP support — no bridge. In `.vscode/mcp.json`:

```json
{ "servers": { "patty": { "type": "http", "url": "http://127.0.0.1:51737/mcp" } } }
```

Running from source instead (`npm run dev`)? Use port `3001` — this repo's own `.vscode/mcp.json` already does.

GitHub Copilot CLI does not read `.vscode/mcp.json`: give it the same `url` with `"type": "http"` under `mcpServers` in
its own `~/.copilot/mcp-config.json` (under `$COPILOT_HOME` when set).

Use `127.0.0.1`, not `localhost` — VS Code's fetch can resolve `localhost` to IPv6 `::1`, and the backend binds loopback-only on IPv4 (`127.0.0.1`) by default (`HOST` is the explicit opt-in to anything else), deliberately not the `::`/`0.0.0.0` wildcard, so by default the REST/MCP surface is not reachable from other devices on the LAN (this API has no auth — a wildcard `HOST` removes that protection). `localhost` resolving to `::1` will fail to connect; `127.0.0.1` always works.

### ChatGPT (not connectable yet)

ChatGPT's servers connect from the internet: needs a paid plan with Developer Mode (Settings → Apps → Advanced → Developer mode) and an HTTPS tunnel:

```bash
cloudflared tunnel --url http://127.0.0.1:51737   # → https://xxx.trycloudflare.com (:3001 from source)
```

**Current limitation: PATTY cannot be connected to ChatGPT yet.** An auth-disabled loopback instance (an explicit `PATTY_AUTH=disabled`) refuses a tunnel's non-loopback `Host` with `403`, and an instance with authentication on (the container, or any `PUBLIC_URL`) needs `Authorization: Bearer ptk_…` on every `/mcp` request — a header this connector cannot send. It becomes possible once the OAuth authorization server lands. Don't expose PATTY through a public tunnel in the meantime.

### Ollama (HTTP mode, untested — needs a bridge client)

Ollama serves models; it has no MCP client. Use a bridge such as `ollmcp` (`uvx ollmcp`, add server by URL `http://127.0.0.1:51737/mcp` — `:3001` from source), MCPHost (unmaintained), or LM Studio (GUI, `mcp.json` like VS Code's). Use a strong tool-calling model (qwen3-class or better) — small models fumble tool arguments; that's the model, not the server.

---

## Docker (container, HTTP on `127.0.0.1:51737`)

The image ([README § Docker](../README.md#docker)) always runs the HTTP transport, so every client connects by URL —
`http://127.0.0.1:51737/mcp` — instead of spawning a process. The compose file publishes the port on host loopback only
(`127.0.0.1:51737:51737`); keep it that way — the container serves plain HTTP. Use `127.0.0.1`, not `localhost`.

> A client that reaches PATTY through a **non-loopback hostname** (a LAN name, a tunnel) needs authentication on — set `PUBLIC_URL`; an auth-disabled instance only answers `127.0.0.1`, `localhost` and `::1` Hosts (and loopback `Origin`s).

The container requires authentication, so every HTTP client sends a **personal access token** as
`Authorization: Bearer ptk_…`:

1. Open <http://127.0.0.1:51737/ui/access/tokens> (the key icon in the dashboard sidebar) in your logged-in browser.
2. Create a token (the page asks for your password again) — *read only* if the client only needs to look at your data, *read and write* if it records or changes
   anything — with an expiry (default 90 days).
3. Copy it from the page that follows. It is shown **once**; PATTY keeps only a hash.
4. Give it to the client as below. Revoke it at `/ui/access/tokens` at any time; the very next request is refused.

A read-only token can use every read tool (`list_*`, `get_*`, `search_transactions`, …) and is refused (`403
insufficient_scope`) on any tool that changes data — the split is listed in [`mcp-tools.md`](mcp-tools.md#scopes-per-tool).
A client that gets `401` with `WWW-Authenticate: Bearer … resource_metadata="…"` has no or a bad token; the metadata URL
resolves to PATTY's [Protected Resource Metadata](auth.md#protected-resource-metadata).

Keep the token out of the config file you commit: use the environment variable or input prompt where the client has one.
Each client's way of sending a custom header was checked against its own documentation:

| Client | Streamable HTTP | How to send `Authorization: Bearer ptk_…` |
|---|---|---|
| Claude Code | native | `claude mcp add --transport http patty http://127.0.0.1:51737/mcp --header "Authorization: Bearer ptk_…"`; or in `.mcp.json`: `{ "mcpServers": { "patty": { "type": "http", "url": "http://127.0.0.1:51737/mcp", "headers": { "Authorization": "Bearer ${PATTY_TOKEN}" } } } }` (`${VAR}` is expanded from the environment) |
| VS Code | native | `.vscode/mcp.json` with a prompted secret: `{ "inputs": [{ "type": "promptString", "id": "patty-token", "description": "PATTY access token", "password": true }], "servers": { "patty": { "type": "http", "url": "http://127.0.0.1:51737/mcp", "headers": { "Authorization": "Bearer ${input:patty-token}" } } } }` — VS Code asks for the value when the server first starts |
| Google Antigravity | native, but the key is **`serverUrl`** (`url`/`httpUrl` are rejected) | `~/.gemini/config/mcp_config.json`: `{ "mcpServers": { "patty": { "serverUrl": "http://127.0.0.1:51737/mcp", "headers": { "Authorization": "Bearer ptk_…" } } } }` — the token sits in the file in clear (its docs do not promise environment substitution in `headers`), so keep that file out of version control |
| OpenAI Codex | native | `~/.codex/config.toml`: `[mcp_servers.patty]` with `url = "http://127.0.0.1:51737/mcp"` and `bearer_token_env_var = "PATTY_TOKEN"` (Codex builds `Authorization: Bearer <value of $PATTY_TOKEN>`); `http_headers` / `env_http_headers` set other headers |
| MCP Inspector | native (Streamable HTTP) | CLI: `npx @modelcontextprotocol/inspector --cli --transport http --server-url http://127.0.0.1:51737/mcp --header "Authorization: Bearer ptk_…" --method tools/list`; a server entry in its config file takes `"headers": { … }` |
| Claude Desktop | `claude_desktop_config.json` only launches stdio servers → local bridge | `mcp-remote` with `--header` (below). *Connectors → Add custom connector* is for internet-hosted servers; I found no documented field there for a static header, so use the bridge. |

Claude Desktop (bridge — `mcp-remote`'s `--header`; the token goes in `env` so the argument has no space in it, which
`mcp-remote` documents as a workaround for Claude Desktop on Windows mangling arguments with spaces, and keeps the secret
out of the process list's arguments):

```json
"mcpServers": {
  "patty": {
    "command": "npx",
    "args": ["-y", "mcp-remote@latest", "http://127.0.0.1:51737/mcp", "--transport", "http-only", "--header", "Authorization:${PATTY_AUTH_HEADER}"],
    "env": { "PATTY_AUTH_HEADER": "Bearer ptk_…" }
  }
}
```

`mcp-remote` also accepts `--header-file <path>` (one `Name: value` per line) to keep the credential out of the
configuration entirely.

If a client cannot send a custom header at all, connect it over stdio instead (the npm sections above): stdio signs in through
the browser (or with `PATTY_TOKEN`) rather than with a header.

The `npx @rfc0/patty@latest setup <tool>` command installs the stdio plugin or writes stdio configs only; for the
container, edit the config by hand as above.

---

## Debugging

```bash
# MCP Inspector requires HTTP mode (it connects over HTTP, not stdio)
MCP_TRANSPORT=http npm run dev   # start in HTTP mode
npm run mcp:inspect              # MCP Inspector UI → http://127.0.0.1:3001/mcp

# HTTP mode healthcheck
curl -s http://127.0.0.1:3001/api/health
```
