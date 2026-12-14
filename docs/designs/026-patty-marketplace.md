# Feature Design 026: The PATTY marketplace

**Type:** Feature design · **Design status:** Proposed · **Implementation status:** In progress ·
**Date:** 2026-12-11 · Extends Feature Design 024 (tool-only clients). Changes `setup` (`docs/mcp-clients.md`).

## Context

Today `npx @rfc0/patty@latest setup <client>` writes or merges each client's MCP config file (six clients). For Claude
Code it also copies two pointer skills into `~/.claude/skills/`. PATTY maintains that code, and it breaks whenever a
client moves its files. Installing, updating and removing are the client's job.

Claude Code, Copilot (CLI, VS Code, app), Codex and Antigravity now install **plugins** from **marketplaces**: git
repositories with a catalog file. A plugin bundles MCP servers and skills. The open Agent Plugins 1.0 format
(`plugin.json`, `skills/`, `mcp.json` at the plugin root) is read by Copilot, VS Code and Codex. Claude Code keeps its
own format (`.claude-plugin/plugin.json`, `.mcp.json`), and Copilot also reads that one.

More MCP servers that help with PATTY's work will come (for example open finance). They need a shared home that
isn't PATTY's own repository.

## Decision

1. **A new repository, `RafaelFCarneiro/patty-marketplace`, is the marketplace.** Its name is `patty`. It holds one
   plugin for now, `patty` (install id `patty@patty`): PATTY's MCP server and its two pointer skills. A later plugin
   (an open-finance MCP, say) is a new entry. Its source is a folder in this repository or its own repository (a
   `github` source).
2. **One plugin folder, two manifests, one set of skills:**

   ```text
   patty-marketplace/
   ├── .claude-plugin/marketplace.json     # Claude Code, Claude Desktop, Copilot
   ├── .agents/plugins/marketplace.json    # Codex
   └── plugins/patty/
       ├── .claude-plugin/plugin.json      # Claude format
       ├── .mcp.json                       # Claude format: { "mcpServers": { "patty": … } }
       ├── plugin.json                     # Agent Plugins 1.0 ($schema)
       ├── mcp.json                        # Agent Plugins 1.0 (explicit "type": "stdio")
       └── skills/{patty-dashboard,patty-tour}/SKILL.md
   ```

   Both MCP files start the same server: `npx -y @rfc0/patty@latest`, named `patty`. Sign-in, the key and the
   database are unchanged, so a user who switches keeps their data. CI fails if the two files disagree.
3. **Skills stay pointers** (024): each one tells the agent to call a tool (`get_dashboard_guide`,
   `get_workflow`). The content lives in PATTY and arrives through tools, so the plugin needs no release to stay
   current. The pointer `SKILL.md` files and their evals move to the marketplace repository. One exception: every
   skill ends with the same section, "If PATTY's tools aren't available" (the server did not start, usually Node.js
   missing or older than 26: check `node -v`, install from nodejs.org, else read the client's MCP logs), and its
   description says it also applies then. It covers the one case no tool can answer, because then no tool exists. The packaged copies and the plugin's match byte for byte: PATTY's skills test pins
   its two against each other, the marketplace's pointer check guards the plugin's.
4. **`setup` per client:**

   | Client | `setup <client>` does |
   |---|---|
   | `claude-code`, `copilot`/`vscode`, `codex` | Prints the two commands (add the marketplace, install `patty@patty`) and writes nothing. `--config` keeps today's file write, for setups where plugins are disabled by the user or their organization. |
   | `claude-desktop`, `opencode`, `antigravity` | Unchanged: writes the config file. Claude Desktop's chat doesn't run a plugin's local MCP; OpenCode has no plugin format; Antigravity's marketplace command takes only its official catalog. |

   **Avoid two copies of the server.** When `setup` prints plugin commands and finds PATTY's own entry in that
   client's config, or PATTY's skill pointers, it says so. `--remove-config` takes out only PATTY's own entry and
   pointers, using the same ownership checks as `--remove-skills` today. Otherwise the client would run PATTY twice
   and show every tool twice.

   **As built** (decided while building, not above):
   - `copilot` and `vscode` are two clients. `copilot` prints Copilot CLI's commands; `vscode` prints VS Code's
     install link (`vscode://chat-plugin/install?source=…&plugin=patty`), since VS Code has no plugin command line.
     `setup copilot` used to write VS Code's `.vscode/mcp.json`; Copilot CLI never reads that file, so
     `copilot --config` now writes Copilot CLI's own `~/.copilot/mcp-config.json` (under `$COPILOT_HOME` when set),
     and `vscode --config` keeps `.vscode/mcp.json`.
   - Codex has no documented install command: `setup codex` prints `codex plugin marketplace add …`, then the
     in-app step (in Codex, `/plugins` → PATTY → `patty` → Install plugin).
   - PATTY's own entry is the `patty` entry exactly as `setup` writes it, with no `env` or only a `PATTY_PROFILE`
     that `--profile` accepts. Any other `patty` entry (an HTTP one, another command, any entry in Codex's
     `config.toml`, which `setup` never writes) is reported and left for the person to remove.
   - Claude Code's `claude mcp add` writes `~/.claude.json` (user scope at the top, local scope under the project's
     path). A `patty` entry there is reported as not `setup`'s own, with `claude mcp remove patty --scope user` (or `--scope local`) to run, and never
     edited.
   - `--profile` on a plugin client needs `--config`: a profile lives in the entry's `env`, which a plugin has none
     of. It is refused before the owner is claimed.
   - `--remove-config` is used alone, like `--remove-skills`; on a config-file client it removes nothing.
5. **Versioning.** The plugin's `version` (both manifests) moves on every change to the plugin. The marketplace is
   released from `main`; the MCP entry stays on `@rfc0/patty@latest`, as `setup` does today.

## Visible changes

- `setup claude-code`, `setup copilot` and `setup codex` print plugin install commands, and `setup vscode` an install
  link, instead of writing files (`--config` for the old behavior). `vscode` is no longer an alias of `copilot`. This is a `feat`, with a `Note:` in the PR, not a breaking change: nothing is
  removed, and the output says what to run.
- In Claude Code, a plugin's MCP server and skills are namespaced under the plugin. Tool permission rules written
  for the old `patty` config entry need the plugin's name.
- `setup <plugin client> --profile <name>` is refused without `--config`. Updating PATTY is a restart of the client
  (the plugin runs `@latest`), not a re-run of `setup`.

## Alternatives

- **The marketplace inside the patty repo.** Ties future third-party MCPs to PATTY's releases and CI. Rejected:
  you want other MCPs there.
- **Agent Plugins format only.** Claude Code doesn't read it. Rejected.
- **Drop `setup`.** Claude Desktop chat, OpenCode and Antigravity still need it. Rejected; it shrinks instead.

## Open points (settled in step 2's client checks)

- When a plugin folder carries both manifests, confirm which one Copilot and VS Code read, and that neither loads
  the server twice.
- Whether `agy plugin install <github URL>` installs the plugin folder in Antigravity. If it does,
  `setup antigravity` joins the first row of the table.
- Whether the demo server (`patty-demo`, used by the tour) belongs in the plugin. For now it does not: the tour
  skill explains how to start the demo.

## Plan

1. **patty-marketplace** (new repo, created by the maintainer): the catalogs, the `patty` plugin, README (install
   per client), CI (`claude plugin validate`, the two MCP files agree, every skill is a pointer), LICENSE.
2. **Client checks** (maintainer, by hand): install `patty@patty` in Claude Code, Claude Desktop (Code and
   Cowork), Copilot CLI, VS Code and Codex. Confirm one `patty` server, the two skills, and that `get_status`
   answers. Record the results in the marketplace README.
3. **PATTY:** `setup` as in Decision 4, `docs/mcp-clients.md` (plugins first, config files second), README and
   `docs/setup.md`. The packaged `skills/` stay one more minor release for `--config` users. Then they are
   removed with `--remove-skills`'s install path; the removal itself stays (a follow-up, not in step 3's change).

## Implementation prompt

### Step 1 — patty-marketplace

```
New repo RafaelFCarneiro/patty-marketplace (empty). Read PATTY's docs/designs/026-patty-marketplace.md and
docs/mcp-clients.md, and PATTY's skills/ (the two pointer skills and their evals).
1. .claude-plugin/marketplace.json: name "patty", owner, description; plugins: [{ name "patty", source
   "./plugins/patty", description }]. .agents/plugins/marketplace.json: the same catalog in Codex's format.
2. plugins/patty: .claude-plugin/plugin.json (name, version 1.0.0, description, repository, license),
   .mcp.json ({ "mcpServers": { "patty": { "command": "npx", "args": ["-y", "@rfc0/patty@latest"] } } }),
   plugin.json (Agent Plugins 1.0 $schema, same name/version/description), mcp.json (same server, "type":
   "stdio"), skills/patty-dashboard and skills/patty-tour copied from PATTY with their evals.
3. CI (GitHub Actions): claude plugin validate on the root; a script that fails when the two MCP files describe
   different servers or the two manifests differ in name or version; a check that every SKILL.md is a pointer
   (it names a PATTY tool and carries no guide content).
4. README: what the marketplace is; install per client (Claude Code, Claude Desktop, Copilot CLI, VS Code,
   Codex); the clients that use `npx @rfc0/patty@latest setup` instead; how to add a plugin.
5. CLAUDE.md: brief rules for this repo (docs brief; every plugin has both manifests; skills are pointers;
   version moves on every plugin change; Conventional Commits; PRs to main).
Commit as feat: the patty plugin for Claude Code, Copilot and Codex. Don't push.
```

### Step 3 — PATTY

```
feat/setup-plugins — design 026 Decision 4 (read the design, docs/mcp-clients.md, src/diplomat/client-config/*,
src/models/client-config.ts and the setup command's composition):
1. setup claude-code | copilot | vscode | codex prints the marketplace-add and install commands for that client
   and writes nothing; --config writes the config file as today.
2. When printing plugin commands, report PATTY's own config entry and skill pointers if present;
   --remove-config removes only PATTY's own (same ownership checks as --remove-skills).
3. claude-desktop, opencode, antigravity unchanged.
4. Every printed line comes from the setup messages module (no literal repeated across call sites); the
   commands are named constants.
Tests: each client's output with and without --config, --remove-config removing only PATTY's own entries and
leaving the person's, the unchanged clients.
Docs: docs/mcp-clients.md (plugins first), README, docs/setup.md, design 026 status.
Gate: npm run lint && npm run typecheck && npm run test:all && npm run build && npm run format:check
Squash title: feat(setup): Claude Code, Copilot and Codex install PATTY as a plugin
### Finish: the Definition of Done (CLAUDE.md), /patty-review (feature-sized), deviations and known limits.
```
