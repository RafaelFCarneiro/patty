# Setup from source

Running PATTY from a checkout. Installing the published package is in the [README](../README.md); everything about
signing in is in [`auth.md`](auth.md).

```bash
npm install
npm run dev   # stdio MCP server + HTTP sidecar (REST /api, /ui dashboards)
```

`npm run dev` pins `PORT=3001`; the published package defaults to `51737`, chosen to avoid common dev-server ports.
`npx ntl` lists every script with a description.

| Surface | From source | Published package |
|---|---|---|
| REST API | `http://127.0.0.1:3001/api` | `http://127.0.0.1:51737/api` |
| MCP (streamable HTTP) | `http://127.0.0.1:3001/mcp` | `http://127.0.0.1:51737/mcp` |
| Demo | — | `http://127.0.0.1:51738` |

The sidecar starts with stdio and is a core feature; `PATTY_HTTP=false` turns it off. `MCP_TRANSPORT=http` serves HTTP
only. A sidecar that cannot bind its port is non-fatal for stdio. `HOST` (default `127.0.0.1`) is the bind address.

## Database and key

The database is a local encrypted libSQL file (`patty.db`). The key comes from, in this order: `PATTY_DB_KEY_FILE`
(a file holding 64 hex characters — containers), `PATTY_DB_KEY` (CI), the OS keychain (generated on first run).
Setting both the file and the variable is a configuration error; with no source and no keychain, startup fails
(`openssl rand -hex 32`). Never commit or log the key. Moving a key or a database between installs:
[`auth.md`](auth.md#moving-an-npm-install-to-docker).

## Signing in during development

`PATTY_AUTH` defaults to `required` everywhere, so `npm run dev` needs a login too. Either claim the owner once:

```bash
npx tsx src/main.ts auth setup
```

or run `PATTY_AUTH=disabled npm run dev` (loopback only; a startup error on an exposed instance). Stdio clients sign in
with `PATTY_TOKEN` or a saved sign-in, otherwise every call answers "not signed in" with a link to approve. Terminal
equivalents (`login`, `logout`, `setup <client>`, `auth reset-password`, `users …`, `key …`, `db …`) and the exact
behaviour of each are in [`auth.md`](auth.md). `setup <client>` installs the published package (the `patty` plugin, or
with `--config` a config entry that runs `npx @rfc0/patty@latest`), never this checkout: to point a client at a source
build, edit its config by hand ([`mcp-clients.md`](mcp-clients.md)). Every printed or documented command is
`npx @rfc0/patty@latest …` (`NPX_COMMAND` in `src/models/package.ts`): an unpinned `npx` prefers a stale installed copy,
and an older build refuses a database a newer one migrated. A stdio client's first question on a fresh instance opens a page in the browser to create the login (`auth.md` § First setup). The process also prints a one-time setup code to stderr; the banner and `/ui/setup`
also show the terminal route (`TERMINAL_SETUP_HINT`, `src/models/auth/message.ts`).

## Docker

```bash
(umask 077; openssl rand -hex 32 > patty_db_key)
```

On Linux, then give the container's `node` user (uid 1000) the key; the file stays owner-only. Docker Desktop maps ownership itself, so skip this there:

```bash
sudo chown 1000 patty_db_key
```

Then start it:

```bash
docker compose up --build
```

Everything is served on
`http://127.0.0.1:51737` over loopback plain HTTP; the first start prints the setup code (`docker compose logs`) to
claim the owner at `/ui/setup`. MCP clients and scripts use `Authorization: Bearer ptk_…`, a token created at
`/ui/access/tokens` ([`mcp-clients.md`](mcp-clients.md)). Verify an image:
`docker build -t patty:ci . && scripts/docker-smoke.sh patty:ci`.

## Run as a background service

To reach PATTY from your phone or another computer on your private network (Tailscale Serve, for example), something
has to keep serving it while no AI client is open. The background service is that: PATTY in HTTP mode with the
[proxy listener](auth.md#the-proxy-listener), started by your computer when you log in, and kept on the same version as
the PATTY your AI clients start. You never pick a version or a port for it.

```bash
npx @rfc0/patty@latest service install --public-url https://<machine>.<tailnet>.ts.net
npx @rfc0/patty@latest service status
npx @rfc0/patty@latest service update   # the latest version, now (uses the network); restarts it if already there
npx @rfc0/patty@latest service remove   # the database and its key stay
```

- **Before installing**, create the owner login on this computer (`/ui` on the main port, or `setup <client>`):
  without it the proxy listener stays closed, so `install` stops and says so.
- **What runs.** `install` copies this version's own files (its `dist`, `node_modules` and native modules) into
  `service/versions/<version>/` in PATTY's data folder, without the network, and records `service/manifest.json`
  (the version, this Node's absolute path, the ports, `PUBLIC_URL`, the unit's name). The service runs that copy with
  that Node, `MCP_TRANSPORT=http` and the proxy settings: never `npx`, `@latest` or your `PATH`. Its log is
  `service/service.log`.
- **The service folder.** `install`, `update` and `remove` replace and delete inside `service/`, so no `service`
  command runs while `DB_PATH` points inside it.
- **Where it is registered.** A LaunchAgent (`~/Library/LaunchAgents/dev.rfc0.patty.plist`) on macOS, a logon
  Scheduled Task (`PATTY`) on Windows, a systemd user unit (`~/.config/systemd/user/patty.service`) on Linux.
- **Ports.** `--proxy-port` defaults to `51739` (the demo uses `51738`); point your proxy at it, never at the main port (`PORT`, `51737`).
  `install` refuses a `PORT` outside 1–65535, and the unit always binds the main port to `127.0.0.1` and trusts only a proxy on this machine
  (`TRUST_PROXY=loopback`), whatever `HOST` or `TRUST_PROXY` your shell or service manager has.
  The service owns the main port. A stdio sidecar that holds it when the service starts keeps it: the service opens the
  proxy listener at once and takes the main port when the sidecar lets it go (it tries every 5 seconds). Sidecars
  started after the service find the port taken and keep their stdio session (ADR-013 Decision 7).
- **Staying in step.** When a newer PATTY starts for an AI client (stdio), before it migrates the database it stops the
  older service, migrates, copies its own files as the service's new version and starts it again: no network, one
  process at a time (a lock in the data folder). If that fails, the AI client's session carries on, one line explains,
  and `service status` and `check_hosting` say the service is older than its database. A service older than its
  database stops at start with that message and is not restarted; `service update` fixes it. Where this shell cannot
  open the database (no key it would find), `service status` says the database's standing is unknown.
- **`update`.** It asks npm for the latest version first. The same version as installed: it only restarts the service.
  An older one: it refuses, naming both, and changes nothing. A newer one: it installs exactly that version into its own
  folder beside the running one,
  stops the service, then moves it over; the folder the running copy uses is never removed or overwritten. Once the
  new version runs, older copies are deleted except the one it replaced.
- **Stopping.** Every stop (`update`, `remove`, following a newer version) waits up to 30 seconds for the process to
  be gone (launchd and Windows report a stop before it is) and up to 30 seconds for its proxy port to be free, so the
  next start never finds the port held. A stop the platform refuses is fine when the service was not running.
  `install`, `update`, `remove` and following hold the same lock, so two of them never overlap.
- **A broken manifest.** If `service/manifest.json` cannot be read, nothing throws: `service status` and
  `check_hosting` say so (its remedy is `reinstall_service`), a stdio start logs one line and carries on, `update` and `install` refuse, and
  `service remove` then `service install` rebuilds it (nothing else can: the unit needs the manifest's address and ports).
- **Windows is experimental.** The Scheduled Task service works but has known gaps: a console window may show; it is
  not restarted after a crash (the Task Scheduler restarts only a task that fails to start); a `%` in a path is not
  safe; and the key file's sharing check reads no Windows ACLs. See
  [issue #364](https://github.com/RafaelFCarneiro/patty/issues/364). `install` on Windows says so.
- **The key.** The service reads the database key from the keychain, like the AI clients. Where no keychain is unlocked
  when it starts (Linux at boot), `install` stops and explains the key file instead; see
  [`auth.md`](auth.md#the-background-service-key-file-and-lingering), which also covers lingering on Linux.

## Demo

`npx @rfc0/patty@latest demo [--country br|us|mx|co] [--reset]` serves a throwaway database of sample data with no
login; it never touches the real database. See [`demo.md`](demo.md).
