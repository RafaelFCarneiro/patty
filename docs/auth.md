# Authentication — operator guide

How PATTY decides who may use its HTTP surface (`/api`, `/mcp`, `/ui`), how an instance gets its first login,
and what that does and doesn't protect. Decisions and rationale: [ADR-033](adr/033-authentication-and-multi-user.md).
Internals (hook, principal, tables): [`architecture.md`](architecture.md) § Authentication.
The flows as diagrams (startup, setup, login, the auth hook, logout/SSE, existing databases): [`auth-flows.md`](auth-flows.md).

> **Status: Phases 1, 2 and 4 of ADR-033, plus [ADR-034](adr/034-local-auth-and-stdio-sign-in.md) steps 1 and 2.** This release ships
> identity (password login, sessions, the setup code), **personal access tokens** (`Authorization: Bearer ptk_…` for `/api` and `/mcp`, with
> read/write scopes), **several users on one instance** — each with a private set of finances (row-level isolation, see
> [Threat model](#threat-model-so-far)) — and **admin user management by invitation** ([Users](#users-roles-and-invitations)). **Authentication is on by
> default, on every install** — a local npm one included: the owner is claimed in the terminal during `setup` ([First setup](#first-setup)), and
> **a stdio session signs in too**, through the browser, for a duration the person chooses ([Signing in Claude (stdio)](#signing-in-claude-stdio)).
> Moving an npm install into Docker: [the guide](#moving-an-npm-install-to-docker). MCP OAuth (Phase 3) comes later — see [What comes next](#what-comes-next).

## Auth modes

`PATTY_AUTH` is `required` or `disabled`. **Unset, it is `required` — everywhere**, the loopback sidecar of a local
npm/stdio install included (ADR-034 §1). `disabled` is an explicit opt-out for development and tests, and only
possible on a loopback bind:

| Situation | `PATTY_AUTH` unset | `PATTY_AUTH=required` | `PATTY_AUTH=disabled` |
|---|---|---|---|
| `HOST` loopback (`127.0.0.1` default, `127.x.x.x`, `::1`, `localhost`), no `PUBLIC_URL`/`TRUST_PROXY` | **required** | required | allowed (explicit, loopback-only) |
| `HOST` `0.0.0.0`, `::`, a LAN IP, any other name | **required** | required | **startup error** |
| any `HOST`, with `PUBLIC_URL` or `TRUST_PROXY` set | **required** | required | **startup error** |
| any `HOST`, with `PATTY_PROXY_PORT` set | **required** | required | **startup error** |

- **`required`** — every route except the [public surface](#the-public-surface) needs a credential: a session on
  `/ui`, a session *or* an [access token](#personal-access-tokens) on `/api` and `/mcp`. The first time, the owner has no
  login yet: [claim it](#first-setup) in the terminal, or with the [setup code](#the-setup-code) in the browser.
- **`disabled`** — every request acts as the owner, with no login: any program on your machine can read and write
  your finances through `127.0.0.1`. Use it for development and tests, not as a way to avoid the login. **It only answers
  requests that say they are for this machine:** the `Host` header must name a loopback host (`127.0.0.1:port`,
  `localhost:port`, `[::1]:port` — a missing or malformed one is refused, and so is anything that is not a bare
  `host[:port]` such as `x@127.0.0.1` or `127.0.0.1/x`), and an `Origin` header, if the client sends
  one, must be a loopback origin (`http` or `https`, any port, so MCP Inspector at `http://localhost:6274` works; the
  opaque `null` is refused). Anything else is `403 forbidden_origin` on every route and method. This closes DNS
  rebinding — a page you visit resolving its own name to `127.0.0.1` so your browser sends it `Host:
  attacker.example` — and cross-site `fetch`/form requests carrying `Origin: https://evil.example`. Clients that send
  no `Origin` (native MCP clients, `curl`) are unaffected. To reach PATTY by any other hostname, set `PUBLIC_URL`,
  which turns authentication on.
- **`disabled` ignores `Authorization` headers entirely** — every request already acts as the owner with every scope,
  so there is nothing for a token to add (and no token pages or resource metadata are served).
- **`disabled` is refused at startup whenever the instance is reachable by anyone else** — a non-loopback `HOST`, or
  `PUBLIC_URL`/`TRUST_PROXY` set (`PATTY_PROXY_PORT` needs `PUBLIC_URL`). A reverse proxy normally connects to a
  loopback bind, so `HOST=127.0.0.1` behind a proxy would otherwise leave the whole internet-facing site logged in as
  the owner.
- **stdio signs in** under `required` ([below](#signing-in-claude-stdio)): the process is spawned by whichever program the
  user pointed at it, so until it holds a credential every tool call, resource read and prompt answers "not signed in".
  Under an explicit `disabled` it acts as the owner, like every other request.
- With no HTTP surface running (`PATTY_HTTP=false` under stdio) there are no sessions or pages to protect, but the stdio
  channel still needs its sign-in — by `PATTY_TOKEN` or `patty login` (the browser link needs the dashboard).

## Settings

| Variable | Meaning |
|---|---|
| `PATTY_AUTH` | `required` \| `disabled`. Default `required`, on every surface; `disabled` is loopback-only. See [Auth modes](#auth-modes). |
| `PATTY_PROFILE` | Which saved stdio sign-in this process uses (`default` if unset; letters, digits, `.` `_` `-`). Two client configs on one machine can sign in as two users. See [Profiles](#profiles). |
| `PATTY_TOKEN` | A personal access token a stdio process signs in with, instead of the browser flow — for headless use and clients that should never prompt. See [`PATTY_TOKEN`](#patty_token). |
| `PUBLIC_URL` | The external **origin** users type, e.g. `https://patty.example.com` — no path, no trailing slash. Optional. `https` turns on the cookie `Secure` flag; it is also the origin the [CSRF check](#csrf) expects. Phase 3 (OAuth) will require it. |
| `TRUST_PROXY` | Passed to Fastify's `trustProxy`: `true`, or trusted addresses/CIDRs (`loopback,10.0.0.0/8`). A hop count (`1`, `2`…) is refused at startup — Fastify trusts nobody for one, since a client reaching PATTY directly could spoof `X-Forwarded-For`; `0` still means no proxy. Set it behind a reverse proxy so [login rate limiting](#brute-force-protection) sees each client's real IP instead of the proxy's: `loopback` for a proxy on the same machine, such as Tailscale Serve. |
| `PATTY_PROXY_PORT` | Opens a second, loopback-only listener for a proxy on a private network (Tailscale Serve), serving MCP (and the public health probe) only. With it, `PUBLIC_URL` (required) and `TRUST_PROXY` describe that listener alone, and the main port stays local. See [The proxy listener](#the-proxy-listener). |

Invalid combinations are rejected at startup with an actionable message.

## The proxy listener

`PATTY_PROXY_PORT` opens a second HTTP listener for a proxy on a private network, such as Tailscale Serve, to forward
to. The main port keeps serving the person on this computer exactly as before.

- **Loopback only.** It binds `127.0.0.1`, whatever `HOST` says. In a container that is the container's own loopback,
  so the proxy must share the container's network.
- **MCP and health only.** It serves `/mcp`, the [discovery documents](#protected-resource-metadata) (`/.well-known/*`) and
  the public `/api/health` probe (status and version, which `service status` reads). Every other path, `/ui` login, setup, invitations and `/api` included, is a plain `404` there, before any
  authentication. A client connects with a [personal access token](#personal-access-tokens) made on this computer.
- **Its own settings.** `PUBLIC_URL` is required with it and names the address the proxy publishes;
  `PUBLIC_URL` and `TRUST_PROXY` apply to this listener only. The main port ignores them: its cookie follows its own
  plain `http` origin, so the local `/ui` login keeps working. Which listener a request reached decides whether it
  came through the proxy, never a header.
- **https only.** A plain `http://` `PUBLIC_URL` is refused with the proxy port, unless it names a loopback host, so
  the listener never publishes MCP unencrypted. Tailscale Serve terminates TLS.
- **Trusts `loopback` by default.** With `TRUST_PROXY` unset, the listener trusts `loopback`, the value for a proxy on
  the same machine such as Tailscale Serve, so the logs show each client's own address and the `PUBLIC_URL` check
sees the host the proxy forwarded. The proxy listener has no rate limiter; login rate limiting is on the main port. A `TRUST_PROXY` value overrides it,
  and `check_hosting` warns about any value other than `loopback`.
- **Read-only for now.** Its tool list names read tools only. Every write tool called through it anyway gets `403`
  `{ "error": { "code": "proxy_writes_closed", "hint": "…" } }`, whatever the token's scope, until dashboards run
  sandboxed, deletes are confirmed by their preview and financial records are marked as untrusted. The same token
  still writes on this computer, through the main port or stdio.
- **No owner, no listener.** While no owner login exists, it does not open, and PATTY logs one line saying to claim
  the owner on the main port first and restart. The main port, the setup code and `/ui/setup` work as usual.
- **A port it cannot bind stops PATTY.** A taken port stops the start with one line naming the port and
  `PATTY_PROXY_PORT`; it never waits for the port like the main sidecar does. The same port as `PORT` is refused when
  the settings are read.
- **HTTP mode only.** It opens where `MCP_TRANSPORT=http` runs (Docker, a service). A stdio process that sees the
  setting logs one line saying it is ignored there and keeps its MCP session; the setting still keeps `PUBLIC_URL`
  and `TRUST_PROXY` off its sidecar.

`check_hosting` (and `GET /api/hosting` on this computer) reports each of these as `ok`, `warn` or `fail` with
its fix; called through the remote connection, it also checks that the request's host is `PUBLIC_URL`'s. A proxy
that forwards no host (the request names only `127.0.0.1`) is reported `ok`, saying the address couldn't be
compared. Only a call through the remote connection proves the proxy listener open; on this computer
`proxy_surface` reports it configured, not verified, and says to ask through the remote connection
(`docs/mcp-tools.md` § check_hosting).

Without `PATTY_PROXY_PORT`, nothing changes: one listener, with `PUBLIC_URL` and `TRUST_PROXY` as above, which is
the reverse-proxy setup of this guide.

### The background service: key file and lingering

`service install` ([`setup.md`](setup.md#run-as-a-background-service)) runs the proxy listener in the background. It
needs the owner login first: without it, it stops and says to create it on this computer. The choices below come
first, since whether an owner exists can only be read with a key the service can use. Two choices are the
person's, and `install` never makes them silently; it stops, explains, and waits for the flag that answers:

- **The key file.** The service reads the database key from the keychain, like stdio, and starts without this
  shell's environment. Where the keychain holds no key it would find (Linux at boot, a session without a keychain, or
  a key this shell takes from `PATTY_DB_KEY` or `PATTY_DB_KEY_FILE`), it stops and explains `PATTY_DB_KEY_FILE`:
  write the key with `key export --to <file>` ([Moving an npm install to Docker](#moving-an-npm-install-to-docker)),
  outside the database's folder and readable only by this OS user, then pass `--key-file <file>`. That flag is the
  yes. `install` refuses a file inside the database's folder or PATTY's `service` folder (or a link to one there), checks the file is
  owner-only, and opens a copy of the database with it before anything else reads the database with it (the owner
  check included); an install refused for another reason (a service already installed, say) never opens it. The
  unit names only the file's path, never the key. Anyone who can read the file can open the
  database. Checking the database never creates a keychain key: a probe without one finds no key and says so.
- **Lingering (Linux).** A systemd user unit runs only while the person is logged in, unless lingering is on, which
  keeps it running after logout and starts it at boot. `install` asks for `--linger` or `--no-linger`; only
  `--linger` runs `loginctl enable-linger`. At boot no keychain is unlocked, so `--linger` also needs `--key-file`.

## The owner, and how an existing database is claimed

An instance starts with **one owner**, and every path to the data you already have leads to it. Other people join by
[invitation](#users-roles-and-invitations).

- A migration inserts the owner row — a stable id, role `admin`, **no e-mail or password** — on **every** database,
  fresh or existing. It touches no other table; your accounts, transactions, budgets and settings are unchanged.
- The owner *is* the "default user": requests in `disabled` mode (and a stdio session under it) act as it. Beyond being the first
  administrator it is nothing special: once another administrator stands, an admin can demote or disable it like anyone else.
- **Setup claims the owner; it never creates a user.** `/ui/setup` and `patty auth setup` both set the existing
  owner's e-mail and password. The **only** flow that inserts a user is an admin's *invite*, and claiming an invite only updates the row
  the invite created — so a database that already holds your data can never end up with an empty account the data doesn't belong to.
- **Setup is for an owner nobody has ever held.** If an admin later reissues the owner's invite (a password reset), the owner keeps its
  e-mail (or username); it is recovered with that invite, not with a setup code, and `/ui/setup` stays closed.

**An existing database (for example, one built up over stdio) therefore keeps all its data.** Upgrade, claim the owner
once ([First setup](#first-setup)), and log in to the data you already have. Nothing is copied or migrated.

> Moving an npm/stdio database into the Docker volume, with the key from your keychain, is a short guide:
> [Moving an npm install to Docker](#moving-an-npm-install-to-docker).

## First setup

Every database starts with an unclaimed owner, so every new local install claims it once.

### In the browser (no terminal)

Connect a client (a plugin, or a config entry) and ask Claude anything about your finances. While the owner is
unclaimed, the stdio process opens a page in your default browser and Claude's first answer is:

*PATTY: let's create your login. A page opened in your browser: enter your e-mail and choose a password there, then ask me again.*

On that page you enter your **e-mail** and choose a **password** (twice; at least 12 characters), and — ticked by default — approve
this Claude session's sign-in (access and duration as on [the sign-in page](#what-you-see)). One submit creates the
login and approves the sign-in in one write, so Claude's next question just works. Untick it to only create the login.

- **The code never passes through the chat** (ADR-039). The process writes a one-time setup code and the sign-in code
  into a private launcher file (`0600`, in a per-user `0700` folder under the temp directory) and asks the OS opener
  (`open`, `explorer`, `xdg-open`, spawned without a shell) to open **that file**. The file redirects to
  `/ui/setup#code=…&connect=…`: the codes ride in the URL **fragment**, which the browser never sends to the server, and the
  page's script removes it from the address bar and history before anything else. The codes are never in a tool result,
  a URL query, a process argument or a log.
- **At most one page a minute.** Asking again within the minute answers the same text without opening another tab; after
  that a new page (with a new code) opens, and the older page answers *A newer setup page was opened*. If Claude's
  sign-in request (or the page's address) changed within that minute, the open tab cannot serve it, so the answer is the
  fallback below until the minute is up. A refused submit (for example, passwords that differ) shows the form again
  with the box and the choices as you left them.
- The launcher file is deleted when the owner is claimed, when a newer page replaces it, when the process exits, and
  (if left behind) at the next start once it is older than the code's 30 minutes. That cleanup only touches this OS
  user's own folder, never a link or another user's folder in its place.
- **No browser to open** — HTTP off, `PUBLIC_URL` set, Linux without a display, or the opener fails — falls back to the
  sign-in instructions, which name the terminal route below.

### From a terminal

The same claim is folded into the command you may already run to connect a client:

```bash
npx @rfc0/patty@latest setup claude-code     # or copilot, vscode, codex, claude-desktop, antigravity, opencode
```

In order, it:

1. **Claims the owner**, if nobody holds its login yet. It asks for your **e-mail**, then a **password** twice, with no
   echo (a bad answer is asked again, three tries at most; the rules are the ones `/ui/setup` applies — a password of at
   least 12 characters, no other rules). If the owner is already claimed it says so in one line and skips the step.
2. **Installs PATTY in the client.** A plugin client (`claude-code`, `copilot`, `vscode`, `codex`) gets the commands that
   install the `patty@patty` plugin printed, and nothing is written ([`mcp-clients.md`](mcp-clients.md#install-as-a-plugin)).
   Any other client, or a plugin client with `--config`, gets its config entry written: an idempotent merge that keeps
   your other keys. With `--profile work` (which a plugin client takes only with `--config`) the entry also gets
   `"env": { "PATTY_PROFILE": "work" }`; nothing is added for the default profile.
3. **Offers to sign that client in now** — "Sign in this client now? [Y/n]" — by running [`login`](#login-and-logout) for the
   client's profile. Declining, or having no terminal, skips it with a one-line hint; the client's first tool call will show a
   sign-in link anyway. A denied or cancelled sign-in never fails the setup.

`patty auth setup` is just step 1, for when the client is already configured (an upgrade, a second machine's
config…). Run either as often as you like.

```bash
npx @rfc0/patty@latest auth setup
```

- **Always `@latest`.** `npx` with no version **prefers an installed copy** over the registry's, so an unpinned command can run
  a stale global install. Every command PATTY prints, and every one in these docs, is pinned
  (`npx @rfc0/patty@latest …`). Check for a stale global copy with `npm ls -g @rfc0/patty` and
  remove it with `npm rm -g @rfc0/patty`. An older build refuses to run against a database a newer one has
  migrated — see [Refusing an older build](#refusing-an-older-build).
- **Scripted installs.** With no terminal there is nothing to ask, so the command fails with instructions —
  *before* it writes any config — instead of hanging. Give it the e-mail and pipe the password in:
  `printf %s "$PASSWORD" | npx @rfc0/patty@latest setup claude-code --username ana@example.com --password-stdin`
  (stdin must be a pipe or a file, not a terminal). On an instance that already has its login, the same command still
  succeeds with whatever name it gives: the step is skipped.
- **An upgrade keeps its data.** Authentication is now on by default, so after upgrading the browser dashboard
  (`/ui`) asks for a login. Run `auth setup` (or `setup <client>` again) **once**: it claims the existing owner, and the
  accounts and transactions you already have are what you see after logging in. Nothing is copied or migrated, and a
  pre-migration backup is still made where a migration rewrites data (see [Backups](#backups-made-before-a-migration)).
- **It never creates a user and never starts a session.** The claim updates the one owner row, spends any setup code still
  outstanding in the same write (so it cannot claim anything afterwards), and does not log you in: sign in at `/ui/login`.
- **Why a terminal, and why no code.** These commands open the database with its key from the OS keychain (or
  `PATTY_DB_KEY_FILE`/`PATTY_DB_KEY`) and neither start HTTP nor stdio. Whoever can do that already controls the
  data, so a code or a current password would add nothing — the terminal is the proof. A sign-in *link* must never itself
  grant access, and a setup code must never pass through a chat.
- **The Docker setup code is unchanged** — the container prints it; open `/ui/setup`.
- The password is never printed or logged and is stored only as an argon2id hash.

## The setup code

While authentication is `required` **and** the owner has no credentials, startup prints a one-time code to
**stderr** (stdout carries the MCP protocol, so it is never used) — once the HTTP server is listening, so the URL it
names is the one really bound (even with `PORT=0`). A second process whose sidecar cannot bind (another one already
owns the port) issues and prints nothing, so it cannot replace the code you were shown. It prints none either while a
setup page it opened itself still holds a working code (one it cannot check counts as not working). Otherwise, if it
takes the port over later, it prints a new code then, which replaces the old one:

```
┌─ patty: first-time setup ─────────────────────────────────────────
│ This instance has no login yet. Claim it with this one-time setup code:
│
│     7QXM-4RTC-HK2V-N8WP-D3ZB
│
│ Open http://127.0.0.1:51737/ui/setup and enter the code, then enter your e-mail and a password,
│ or run `npx @rfc0/patty@latest auth setup` in a terminal.
```

```bash
docker compose logs patty        # Docker
```

- Open `/ui/setup`, enter the code, enter your **e-mail** and choose a **password** (12 to 1,024 characters, no other
  rules — a long passphrase is best). You are logged in straight away. The page and the banner both also name the
  terminal route, [`auth setup`](#first-setup): a stdio-spawned process's stderr lands in the client's log files, where
  the code is hard to find.
- The code is 100 random bits, valid for **30 minutes**, and **single use**. Only its SHA-256 is stored; the plaintext
  exists in the log line and nowhere else.
- **A restart while still unclaimed prints a fresh code and invalidates the previous one** (there is only ever one code, replaced in place — even if two processes start together, only the last one stored works). Lost the code? Restart.
- Once the owner is claimed — by the code or from the terminal — no code is issued, `/ui/setup` redirects to login and a POST to it is refused (`409`).
- No code is printed in `disabled` mode.

Without the code nobody can claim an exposed instance: there is no window in which "whoever gets there first" wins.

## Login, sessions, logout

- **Passwords** are hashed with **argon2id** (`@node-rs/argon2`, OWASP first-choice parameters: 46 MiB, 1 pass,
  1 lane) and verified in constant time. E-mails are case-insensitive (stored lower-cased).
- **Login** (`/ui/login`) fails with one message — "Invalid e-mail or password." — for an unknown user, a wrong
  password, a disabled user, or the not-yet-claimed owner. An unknown name is verified against a dummy hash so it
  takes as long as a wrong password.
- A **session** is an opaque 256-bit random token in the `patty_session` cookie
  (`HttpOnly`, `SameSite=Lax`, `Path=/`, plus `Secure` when `PUBLIC_URL` is `https`). The database stores only the
  token's SHA-256, so reading the database yields no usable session.
- **Expiry is sliding with an absolute cap:** 24 hours after last use, and never more than 30 days after login.
  The cookie itself lives for the 30-day cap and is never re-issued — the server's idle expiry is what ends a quiet
  session. Activity is recorded at most every 5 minutes. Expired sessions are deleted when they are presented, at each login,
  and at startup.
- **Logout** (the button at the bottom of the sidebar, or `POST /ui/logout`) deletes the session row, so the token is
  dead immediately — not merely forgotten by the browser. If the delete keeps losing to other writes, the cookie is
  kept and a page (in the browser's language) says you are still signed in, with a button to try again. An unexpected
  database error is still a `500`.
- The `next` parameter that returns you to the page you were on is accepted only if it is a same-origin path under
  `/ui`; anything else lands on `/ui`.
- A [disabled](#disabling-a-user) user or a deleted session is rejected on the next request.

### The sign-in e-mail

A login is an e-mail. PATTY only checks that it looks like one: it sends no message and does not confirm that the
address is yours. Capital letters do not matter. PATTY does not put it in logs, URLs, MCP tool results or new change
history entries. An older history entry whose stored username looks like an e-mail stays stored and is not shown.

- **A new login** (first setup in the browser or a terminal, an invitation) takes an e-mail. The terminal options keep
  their names: `--username`, `--user` and `users invite <e-mail>`.
- **A login made with a username** keeps working until its owner saves an e-mail, however long that takes. The next time
  they open the browser, sign in with the username and password as before: every page asks for the e-mail first, and
  then continues to the page they wanted. From then on only the e-mail signs in. Nothing else changes: data, AI clients,
  tokens and other sessions stay. `/api`, `/mcp` and stdio are not held.
- **Changing it:** `/ui/access/email` (linked from the access tokens page), with your password. An e-mail another person
  uses is refused. No tool and no `/api` route does this. A form left open while the browser signed in as someone else
  changes nothing.
- **A typo at save time** would leave you unsure what to type. `npx @rfc0/patty@latest users list` in the terminal shows
  every login as stored; sign in with what it shows and change it, or run `auth reset-password --user <that>` if the
  password is lost too.
- **Addresses with accented or other non-ASCII characters, internationalized (`xn--`) domains, or symbols like `#` and
  `/` are not accepted yet**, and the message says so.

## Signing in Claude (stdio)

A stdio server is started by a client — Claude Desktop, Claude Code, Copilot — that you pointed at it, and several programs
on a machine can do the same. So a stdio session **acts as nobody until it signs in**, and the sign-in is something *you* grant
in the browser, for as long as *you* choose. (The MCP spec says a stdio server should take its credentials from the environment
and should not run the HTTP authorization flow; a URL-mode elicitation is explicitly not for authorizing the user to the server.
So the sign-in happens outside the protocol, and what it produces is read from the keychain or the environment on later starts.)

### What you see

1. Claude's first tool call (or resource read, or prompt) returns an ordinary error:
   *PATTY: not signed in. Open http://127.0.0.1:51737/ui/connect?code=ABCD-EFGH and confirm the code ABCD-EFGH.*
   (`initialize` and the tool/resource/prompt **lists** still work, so the client can show the server.) While the owner is
   unclaimed a page opens instead ([First setup](#in-the-browser-no-terminal)); only when none can be opened it adds:
   *Owner not set up yet? Run `npx @rfc0/patty@latest auth setup`.* With `PATTY_HTTP=false` there is no
   page to link to, so it says to use `npx @rfc0/patty@latest login` or `PATTY_TOKEN` instead. The link names this process's own dashboard (or `PUBLIC_URL`); if
   that dashboard could not start — say another PATTY already owns the port — the session serves the page itself from a **temporary server on a free `localhost` port, on this
   database**, for as long as the request is pending (it never points at whatever else is listening on the configured port: that may have opened a different database).
2. You open the link. If you are not logged in you log in first and land on the same page. The page shows **the client's name and
   version ("reported by the client"), the profile, when it asked, and the code** — confirm the code is the one Claude showed —
   and the warning *Only approve if you just asked a Claude session on this machine to connect.*
3. You choose **access** (read only, or read and write) and **how long** (below), then enter **your password** and choose **Approve**, or choose **Deny** (which asks for no password). The form is
   pre-selected with what you chose last time for this client and profile (read-only for 24 hours the first time). Approving mints a credential just as creating a token does, so it re-asks the password (step-up): a wrong or missing one leaves the request pending for you to retry within its 10 minutes, and counts toward a throttle of its own with the login page's limits.
4. Claude's next call goes through. The process polls for the approval every 2 seconds, so a sign-in you approved is picked up
   even before the next call.

### How long it lasts

| Choice | Behavior |
|---|---|
| **This session only** (worded after the client — "This Claude Desktop session only") | Kept in the process's memory, **never written to the keychain**. Revoked when the process exits (best effort); capped at **12 hours** in case the process died without cleaning up. The next Claude session asks again. Not offered for `patty login`. |
| **24 hours** (default) | Saved in the OS keychain for the profile; expires 24 h after you approved. |
| **7 days** | Saved in the keychain. |
| **30 days** (the default maximum) | Saved in the keychain. |

- **Expiry is absolute**, counted from your approval; using the sign-in never extends it. When it ends, the next call shows a fresh link.
- **An admin can lower the maximum** for the whole instance ([the sign-in cap](#the-sign-in-cap)): the page then offers nothing longer, and an approval is clamped to it. Sign-ins already granted keep their expiry.
- A restart of the client needs no new approval while a saved sign-in is still valid ("silently signed in").
- **Every sign-in is visible and revocable** at [`/ui/access/tokens`](#personal-access-tokens) — a "Claude sign-ins" table (client,
  profile, access, signed in, expires, last used) beside your personal access tokens. Revoking takes effect on that client's **next call**: the
  stdio process re-validates its credential on every tool call, resource read and prompt get, and deletes a saved credential that
  turns out invalid.
- A sign-in is a token (`kind: stdio`), authenticated, listed and revoked through the same code as a personal access token. It is accepted only on the
  stdio channel: presented as a bearer on `/api` or `/mcp` it is `401`.
- A read-only sign-in that calls a write tool gets the usual `insufficient_scope` error. A pending request lives 10 minutes and works once.

### Where the credential comes from

In this order, and only the first that applies:

1. **`PATTY_TOKEN`** — see [below](#patty_token). If it is set and invalid, the server says so; it **never falls back** to a saved sign-in.
2. **A saved sign-in** in the OS keychain: service `patty`, account `signin:<profile>:<dbId>`, where `dbId` is the first 12 hex characters of the SHA-256 of the
   absolute database path — so a development database and a production one never share a sign-in.
3. **None** → "not signed in", as above.

### Profiles

`PATTY_PROFILE` (default `default`) names the saved sign-in. Give each client config its own profile and each signs in separately
(`setup --profile work` writes it into the client's `env`; `login --profile work` signs it in; `logout --profile work` signs it out).
Each profile holds its own sign-in, so two client configs on one machine can be signed in as two different users — each approves in the browser as themselves.

### `PATTY_TOKEN`

Put a [personal access token](#personal-access-tokens) in the client's environment for headless use — CI, scripts, a config that should never prompt:

```json
{ "mcpServers": { "patty": { "command": "npx", "args": ["-y", "@rfc0/patty@latest"], "env": { "PATTY_TOKEN": "ptk_…" } } } }
```

Its scopes and expiry apply as they would over HTTP. An **empty** `PATTY_TOKEN` counts as unset (a config template that expands a missing variable to nothing falls through to the keychain and the browser sign-in, not to the strict token path). The token is validated on every call, so revoking it takes effect on the next one. A malformed, unknown,
revoked or expired token gets a clear error — never a silent fallback to the keychain — and the token is never echoed. Prefer the browser sign-in where you can: it keeps the secret in the keychain rather than in a JSON file that syncs and gets shared.

### `login` and `logout`

```bash
npx @rfc0/patty@latest login [--profile <p>] [--duration 24h|7d|30d] [--scope read|write]
npx @rfc0/patty@latest logout [--profile <p>]
```

`login` runs the same flow from a terminal: it prints the link and the code, waits for you to approve, and saves the result to the keychain profile (if the keychain
refuses, it revokes the sign-in again rather than leave a secret nothing can find). `--duration` and `--scope` only **pre-select** the page; you still choose. It needs
no dashboard to be running: it **starts a temporary server of its own on a free port of `localhost` (loopback only, and a host name of its own, so its session cookie never replaces that of a PATTY open at `127.0.0.1` — cookies are keyed by host, not port) for the length of the
login** (authentication required, the same database) and closes it afterwards — it never reuses a server already on `HOST:PORT`, which may have opened a different database. Ctrl-C cancels cleanly (exit 130). Under `PATTY_AUTH=disabled` there is nothing to sign in to and it says so.
`logout` revokes the profile's saved sign-in and deletes the keychain entry; with nothing saved it says so and succeeds.

### Phishing and its limits

On a multi-user instance, user A could send user B the link and hope B approves it, handing A's client B's data. The defences are layered: the page needs **B's own login**;
it shows the **code**, which must match what the client displayed, plus the client's name and the time, with an explicit warning; the link and code **grant nothing by
themselves** (only a logged-in person's approval does, it needs *that* person's password as well as their session, and it binds to them); and a request expires in 10 minutes and can be redeemed once. The URL
carries only the user code; the device code that redeems it never leaves the process that asked, and only its hash is stored.

What none of this does: see [the limit on your own OS account](#threat-model-so-far) below.

## Refusing an older build

A stale `npx` or global install once resolved an unpinned command to an old build, which did not know `auth setup`, started as a server, and failed against a newer
schema. Two things now make that impossible. Every command is pinned to `@latest` (above), and **every entrypoint that opens the database** — the server (stdio/HTTP), the sidecar and every
command (`setup`, `auth …`, `login`, `logout`) — first compares the database's newest applied migration with the newest this build ships. If the database is ahead it exits
non-zero with this, before it copies, migrates, seeds or writes anything:

> patty: this build (v1.2.3) is older than your database (it has migrations this version doesn't know). Update with `npx @rfc0/patty@latest`, or check for a stale global install: `npm ls -g @rfc0/patty`.

A fresh database, or one at or behind the build, proceeds as always. The
[background service](setup.md#run-as-a-background-service) prints its own line instead and exits with its restart
code, so its unit starts it again and `npx` brings the latest version. The guard protects only builds that include it (see [`releasing.md`](releasing.md)).
Unknown commands (`patty bogus`, `patty auth bogus`) print the usage and exit non-zero — they never fall through to starting a server.

## Reset a password

PATTY sends no recovery e-mail; recovery is a terminal command, trusted the same way as [`auth setup`](#first-setup):

```bash
npx @rfc0/patty@latest auth reset-password            # the owner
npx @rfc0/patty@latest auth reset-password --user ana@example.com # a named user
```

It asks for the new password twice, no echo (or `--password-stdin`), then in **one write**:

- replaces that user's password hash;
- **deletes every session** of that user (their browsers are logged out on the next request);
- **revokes every still-live access token** of that user (`revoked_at` is set and the rows are kept, so the list still
  shows what existed).

(For someone who should choose their own password instead, [`users reissue`](#reissue-and-password-resets) clears it and issues an invite.) It prints how many sessions ended and tokens were revoked. A session created by a login in the instant between the command reading the user's sessions and committing is not ended by that run; run it again if the server was busy. Other users' rows are never touched. An unknown `--user` is a
clear error before any password is asked (`--user` takes the e-mail, or the old username of someone who has not saved
one); an owner never set up is pointed at `auth setup`, and someone whose password was cleared at `users reissue`.

## Users, roles and invitations

Several people can share one instance, each seeing only their own finances (the shared defaults aside — see the [threat model](#threat-model-so-far)).
There is no self-registration, and **an administrator never learns anyone's password**: an admin creates a user with their e-mail and a role, and the
person sets their own password by claiming an invite.

| Role | May |
|---|---|
| `member` | Everything on their own data: the dashboards, `/api`, MCP, their own tokens and Claude sign-ins. User management does not exist for them (below). |
| `admin` | The same, **plus** user management and the instance's sign-in cap. The owner is the first admin and nothing more special than that. |

**User management is session-only and admin-only.** It is browser pages under `/ui/access/users` and, in a terminal that can open the database,
`patty users …`. It is **not** an MCP tool, not an `/api` route, and unreachable with a bearer token of any scope (`/ui` ignores a bearer altogether). A member's
request to any of those pages — the list or any form post — is answered exactly as for a page that does not exist (the framework's own `404`), not with a `403` that would
announce it. (One difference remains: a form POST to a path that really does not exist is a `415`, because the form parser is only registered inside the pages that take forms.)
The Access page links to Users for admins only.

### Inviting someone

At **`/ui/access/users`** (admins), *Invite a user* takes an e-mail, a role and **your own password again** (like creating a token: a script running in a dashboard page
holds your session but not your password, so it cannot invite anyone on its own). The result page shows a **link and a code, once** — PATTY keeps only the code's SHA-256 —
valid for **72 hours** and for a single use. Send them privately: whoever opens the link first chooses the password.

- The user exists straight away as `invited`: an e-mail and a role, no password, so nobody can log in as them yet. E-mails are unique, case-insensitively, among everyone —
  invited and disabled users included.
- **At most one unclaimed invite per user:** issuing a new one removes the previous one in the same write.
- From a terminal: `npx @rfc0/patty@latest users invite ana@example.com [--admin]` prints the code (no password — the terminal holds the database key) and, when `PUBLIC_URL` is set, the link. Without it the
  terminal prints only the claim page's path, `/ui/access/invite`: it starts no server, so it cannot know which process on
  `HOST:PORT` serves this database, and a link there could hand the code to another one. Type the code on that page.

### Claiming an invite

The link opens **`/ui/access/invite?code=…`** (two segments under `/ui/access`, like the token and user pages, so it can never shadow a dashboard — the one-segment `/ui/:name` namespace) (the code may also be typed in): the page shows the form for the invite code and a password (12 to 1,024 characters, no other rules —
the same as `/ui/setup`). Claiming **updates the row the invite created** (it sets the password and stamps the first login), spends the invite, and starts a session, so the person
**lands signed in**.

- **Single use, expiring, hashed.** A used, expired, mistyped, revoked (replaced by a newer one) or disabled-user's invite is refused with one and the same message.
- **Throttled like setup:** failures are counted per client address, and per address and code (5 per address and code, 20 per address, in 15 minutes, then `429`), and the POST is Origin-checked whenever a browser declares one.
- **An invite link is a short-lived bearer secret.** The page answers `Referrer-Policy: strict-origin` (also on its error answers: no path or query — so never the code — leaves in a `Referer`; it is deliberately not `no-referrer`, because with that policy a browser sends `Origin: null` on the page's own form post and the [CSRF check](#csrf) would refuse every claim), is `no-store` and locked down like the other sign-in pages, and the HTTP request log
  replaces the value of the `code` query parameter. The code is never stored or logged in plaintext; the one place it is shown is the invite result page.

### Reissue and password resets

*Reissue invite* (or `users reissue ana@example.com`) works on a user who has not claimed their invite yet — it replaces it — **and as an admin-driven password reset** for one who has: in the same write it clears their
password and **deletes every session and revokes every token and Claude sign-in** they hold, so the new invite is the only way back in. (It asks your password; a disabled user must be enabled first.)
This is different from the terminal's [`auth reset-password`](#reset-a-password), where the *operator chooses* the new password.

### Disabling a user

*Disable* (or `users disable ana@example.com`) sets `disabled_at` and, **in the same write**, deletes every session and revokes every personal access token and stdio sign-in of that user. There is no instant at which the user is
disabled but a credential still works: the next request on every channel — login, a session cookie, a bearer token, a Claude sign-in over stdio, and a sign-in they had approved but not yet picked up — is refused.
Users are **disabled, never deleted**: their rows stay theirs, and their e-mail stays taken.

*Enable* (it asks your password too) only restores the ability to log in. The sessions, tokens and sign-ins ended at the disable stay ended; the person logs in again and signs their clients in again.

### Guards

- An admin **cannot disable or demote themself** — ask another admin.
- **The instance always keeps at least one active admin** (an admin who can log in right now): disabling, demoting or resetting the last one is refused, from the browser and from the terminal alike. Two admins acting on each other at the same moment cannot both succeed: each action checks
  the admins it leaves standing are unchanged, so one of the two finds the world changed, re-checks, and is refused.
- Role changes, disables and resets take effect on the person's very next request (their role is read from the database every time).

### The sign-in cap

Admins can lower the longest a Claude sign-in may last for the whole instance (the *Longest Claude sign-in* form on the Users page: 24 hours, 7 days or 30 days; the default is 30 days, today's maximum).
The consent page offers only durations up to the cap, and **approving clamps** whatever was chosen to the cap — a hand-made form cannot ask for more. The cap applies to approvals made **after** it is set:
**sign-ins already granted keep the expiry they were given** (one approved before the cap fell but not yet picked up is clamped when it is picked up). "This session only" (at most 12 hours) is always allowed. Changing the cap asks your password.

## Personal access tokens

A personal access token (PAT) lets a script or an MCP client that cannot open a browser call `/api` and `/mcp`.
Create and revoke them at **`/ui/access/tokens`** (the key icon in the dashboard sidebar; only present when authentication is
`required`).

- **Format:** `ptk_` followed by 32 random bytes, base64url (47 characters). The fixed prefix makes a leaked token
  greppable — in a repo, a log, a paste.
- **Shown once.** `POST /ui/access/tokens` answers with the plaintext on that one page. PATTY stores only its **SHA-256**
  and a display prefix (`ptk_` + the first 6 characters) so you can tell tokens apart in the list. Lose it and you
  revoke it and create another. The plaintext is never logged: request logs redact `Authorization`, and nothing else
  receives it.
- **Name, access, expiry, and your password.** Access is *read only* or *read and write* (see [Scopes](#scopes)). Expiry is 30,
  90 or 365 days — the form defaults to 90, and there is **no "never"** (ADR-034 §6). Creating a token asks for your **login password again**: a dashboard can
  contain a script (a write-scoped client may save one with `save_dashboard`) that runs in the dashboard's origin with
  your session cookie, but it does not know your password, so it cannot mint itself a token. A wrong password is `403` and
  counts toward a [rate limit](#brute-force-protection) like the login page's.
- **Listed with:** name, prefix, access, created, **last used**, expires and status (`active`, `expired`, `revoked`). The same page lists your [stdio sign-ins](#signing-in-claude-stdio) in a separate table, with the same revoke.
  `last used` is rewritten at most every 5 minutes, like a session's activity.
- **Legacy tokens.** A token created before ADR-034 may have no expiry. It keeps working until it is revoked, and the
  list shows it as **"No expiry (legacy)"** — revoke it and mint a new one when convenient. New tokens always expire.
- **Revoke** sets `revoked_at` and keeps the row, so you can still see what existed; it takes effect on the very next
  request. Revoking twice is harmless.
- A token stops working when it is revoked, when it expires, or if its owner can no longer log in.
- **Token management is session-only.** `/ui/access/tokens` is a browser page behind the session cookie and the
  [CSRF check](#csrf). A bearer token is never accepted on `/ui`, and there is no `/api` or `/mcp` route (or MCP tool)
  that manages tokens — so a token can never mint, widen or revoke another token directly. Revoking needs no password (it only
  removes access, and you can always mint again).

### How a request authenticates

On `/api` and `/mcp` an `Authorization` header is **authoritative**:

| Request | Result |
|---|---|
| `Authorization: Bearer ptk_…`, valid | Acts as the token's user with the token's scopes. The cookie, if any, is ignored. **No CSRF check** — a bearer is not an ambient credential, a hostile page cannot make a browser attach it. |
| `Authorization` present but not a valid `Bearer ptk_…` (another scheme, unknown, revoked or expired token) | `401 invalid_token`. The session cookie is **not** tried: a bad bearer never falls back to a session. |
| No `Authorization`, valid session cookie | Acts as the owner with every scope; unsafe methods are [CSRF-checked](#csrf) as before. |
| Neither | `401` with a [challenge](#challenges). |

On `/ui` the header is ignored: a bearer there is just "no credential", so the redirect to login applies. In
`disabled` mode the header is ignored everywhere.

### Scopes

| Scope | Allows |
|---|---|
| `patty:read` | `GET`/`HEAD` on `/api`; every MCP tool marked read-only; MCP resources and prompts; `initialize`, `tools/list`, `ping`. |
| `patty:write` | Everything else on `/api` and every other MCP tool — and, by implication, everything `read` allows. |

A session and the trusted owner (auth `disabled`) hold both scopes; a stdio sign-in holds the scopes its approver chose.

- **REST:** every route definition declares its scope (`RouteDefinition.scope`); the rule is *`GET`/`HEAD` → read,
  every other method → write*, pinned by a unit test. The auth hook compares the token's scopes with the matched route's.
- **MCP:** a tool's scope comes from its `annotations.readOnlyHint` — `true` → read, otherwise write; a tool cannot be
  registered without declaring one, and a unit test lists the whole read/write split so a reclassification is a
  reviewed diff ([`mcp-tools.md`](mcp-tools.md#scopes-per-tool)). `POST /mcp` is checked **twice**: the HTTP edge reads the
  JSON-RPC body (each message, for a batch) and refuses a `tools/call` of a write tool from a read-only token before any
  tool runs; and every tool re-checks the principal the edge passed to the transport (`req.auth` → `extra.authInfo`).
  A tool the server cannot place counts as write.

### Challenges

Refusals follow [RFC 6750 §3](https://www.rfc-editor.org/rfc/rfc6750#section-3) and the MCP authorization spec, and the
`WWW-Authenticate` value is built in one place:

| Situation | Status | `WWW-Authenticate` |
|---|---|---|
| No credential on `/api`, `/mcp` | `401` | `Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/mcp", scope="patty:read patty:write"` |
| Invalid, expired, revoked or malformed bearer | `401` | `Bearer error="invalid_token", resource_metadata="…"` |
| Token lacks the scope | `403` | `Bearer error="insufficient_scope", scope="patty:write", resource_metadata="…"` |

`<origin>` is `PUBLIC_URL`, else the request's own origin when it arrived at a loopback host; if neither is known
(a LAN hostname with no `PUBLIC_URL`) `resource_metadata` is left out rather than guessed.

### Protected Resource Metadata

`GET /.well-known/oauth-protected-resource/mcp` ([RFC 9728 §3](https://www.rfc-editor.org/rfc/rfc9728#section-3): the
well-known URI with the path inserted, for resource `<origin>/mcp`) and `GET /.well-known/oauth-protected-resource`
return the same document, with no credential:

```json
{
  "resource": "https://patty.example.com/mcp",
  "scopes_supported": ["patty:read", "patty:write"],
  "bearer_methods_supported": ["header"],
  "resource_name": "PATTY"
}
```

`authorization_servers` is optional in RFC 9728 and absent until Phase 3 adds the in-process OAuth server;
`offline_access` is never listed. Without `PUBLIC_URL` and on a non-loopback `Host` the answer is `404` with a hint to set
`PUBLIC_URL`. Not served when authentication is `disabled`.

### Connecting a client

Send `Authorization: Bearer ptk_…` — see [`mcp-clients.md`](mcp-clients.md#docker-container-http-on-12700151737) for each client.

## Change history

PATTY records what was added, edited and deleted in your records, when and by whom; you read it with `list_changes`
([`mcp-tools.md`](mcp-tools.md#list_changes)) or `GET /api/changes`, and you see only what you did. Any credential with
read access reads all of it, including what other clients did. A change made in the browser has no name, only
`session`. An older entry keeps the username stored with it, unless that looks like an e-mail: then it is not shown.

Only you can clear it, at **`/ui/access/history`** (auth `required` only), signed in in the browser (the Activity page
links to it):

- The page says how many actions will be removed and since when. It asks for your **login password again**, with the
  same [rate limit](#brute-force-protection) rules as creating a token. A wrong password is `403`.
- It removes what it announced. What is recorded after the page was opened stays, including the later lines of an
  import that was still running, and sending the same form again removes nothing more. Your records are not touched, and
  clearing is not itself recorded.
- A bearer token, a stdio sign-in and an MCP client cannot reach it: there is no `/api` route and no tool.
- With `PATTY_AUTH=disabled` there is no password and no session, so there is no way to clear it.
- The history is part of the database file: a backup made before clearing still has it.

## The public surface

Without a session, in `required` mode, exactly these answer:

| Route | Why |
|---|---|
| `GET /api/health` | Liveness plus `db: ok \| error` — nothing else. The container `HEALTHCHECK` uses it. |
| `GET`/`POST /ui/login`, `GET`/`POST /ui/setup`, `GET`/`POST /ui/access/invite` | They create the session (`/ui/access/invite` is where an invited person claims their invite). |
| `GET /ui/assets/app.css`, `GET /ui/assets/setup.js` | The one stylesheet those pages use, and the setup page's script (it reads the codes from the URL fragment). |
| `GET /ui/assets/favicon.ico`, `GET /ui/assets/patty-icon-180.png` | The icons those pages name. |
| `GET /.well-known/oauth-protected-resource`, `GET /.well-known/oauth-protected-resource/mcp` | [Protected Resource Metadata](#protected-resource-metadata) (RFC 9728): a client reads it from the 401 challenge, before it holds any token. Only in `required` mode. |

Everything else — `/api/status`, the rest of `/api`, `/mcp`, `/ui`, `/ui/events`, the other UI assets, and any path
that doesn't exist — is `401` JSON with a [`WWW-Authenticate` challenge](#challenges) (`/api`, `/mcp`, anything outside
`/ui`) or a redirect (`/ui`: to `/ui/setup` while the owner is unclaimed, otherwise to `/ui/login`). A dashboard's
frame page and page script (`/ui/frame/:name`, `/ui/assets/dashboards/:file`) answer that `401` instead of redirecting.
The list lives in one constant (`PUBLIC_ROUTES`, `src/diplomat/http/auth-paths.ts`), and a test enumerates every route
Fastify registers to prove nothing else is reachable.

## CSRF

A browser attaches the session cookie to any request to your instance, including ones a hostile page triggers. On top
of `SameSite=Lax`, every **unsafe** request (`POST`/`PUT`/`PATCH`/`DELETE` — including `POST /mcp`) that is authenticated
by the session cookie must declare, in `Origin` (or, failing that, `Referer`), an origin PATTY recognises:

- `PUBLIC_URL`, when set; and
- the request's own origin **when it arrived at a loopback host** (`127.0.0.1:51737`, `localhost`) — so a local
  operator using a container's loopback port publish works without any setting.

Anything else is `403 forbidden_origin`. A non-loopback `Host` is never trusted as an origin on its own, so with no
`PUBLIC_URL` an instance reached at a LAN name refuses cookie-authenticated writes and says to set `PUBLIC_URL`.
`GET`/`HEAD` are unaffected, and so are bearer-authenticated requests (no ambient credential to forge). The pre-session `POST`s (`/ui/login`, `/ui/setup`) are checked too whenever a browser
declares an origin, so a hostile page cannot log you in as someone else; a client that declares none (`curl`, a
script) has no browser to defend.

## Brute-force protection

Login, setup and [invite claims](#claiming-an-invite) are rate-limited in process, per client IP **and** per client IP
and submitted name together (for a claim, per code): 5 failures at one name from one IP, and 20 per IP in any 15
minutes, then `429` — even for the correct password — until the window clears. The password re-asks (token creation,
connect approval, user administration, changing the e-mail, clearing the change history) are limited the same way, by IP
and by IP and user, each with its own count. No count is per username alone, so wrong guesses from another address never
block yours. A successful login clears your address's count for that name. Failures are counted for unknown names too,
so the limiter reveals nothing. People who share an address share its limits, and guesses at one name from many
addresses are not capped in total: each address has both limits and the password check is slow. Behind a reverse proxy
set `TRUST_PROXY`, or every client shares the proxy's IP, and 5 failed logins at one name, or 20 at any names, from
anyone block everyone behind it. Name the proxy's address or CIDR (`TRUST_PROXY=loopback` for a proxy on the same
machine, which is the setting for Tailscale Serve) rather than `true`: `true` trusts any client's `X-Forwarded-For`,
which lets an attacker pick the IP the limiter sees, or send a new one on every guess and escape both limits. A hop
count is refused at startup: Fastify cannot check that the immediate peer is the proxy, so it would trust no one. A
proxy in front of PATTY publishes its whole origin (`/ui`, login and `/api` as well as `/mcp`) to everyone who can reach
the proxy.

## Moving an npm install to Docker

The data and its encryption key have to travel together, and the key must never sit next to the data. The container
cannot read your OS keychain, so the key goes to a file it mounts as a secret. Two terminal commands do the exporting
(`key export` and `db export`; they are not reachable from MCP, HTTP or a token):

- `key export --to <file>` writes the database key to a new file usable as `PATTY_DB_KEY_FILE`. It is a deliberate act
  (ADR-035 §2): the file is the one thing that lets anyone with a copy of the database read it, and it is easy to forget,
  sync or back up next to the data. So it is **interactive only** — with no terminal it is refused before the database is
  opened, and there is no `--password-stdin` (the flag is an unknown-flag error), so it cannot be scripted. A bad
  destination is refused before anything is asked. It then asks for **an administrator's e-mail (or username) and
  password** (no echo) and checks them against the stored hash like the dashboard's step-up flows do; while the owner is
  unclaimed there is no password to check, so it points to `auth setup` instead. An unknown user, a wrong password, a
  member and a disabled user all get the same refusal and each costs one full password check. A fixed delay follows a
  wrong answer and a run allows three attempts, then exits non-zero having written nothing (a CLI run is its own
  process, so it cannot share the server's in-memory login limiter). After that it says what the file is — the key that
  decrypts the database; keep it somewhere safe, never where a backup of the database lives, and delete it once used —
  and writes only after you type `yes`. Ctrl-C or Ctrl-D at any prompt writes nothing. The administrators are read from
  the database as it is (nothing is migrated or seeded), so a database older than the users table (migration 0018)
  cannot be checked: start a current build once to migrate it, then export. It resolves the key the way the server does
  (file, then env var, then keychain), proves it by opening your database with it and reading once, and only then
  writes. The file is created owner-only (`0600`), is never overwritten (there is no `--force`), and cannot be in the
  database's own directory or under it (real paths are compared, so a relative path or a symlink does not get around
  it). A keychain that cannot be read or written (locked, access denied) is an error — `KEYCHAIN_LOCKED_MESSAGE`, with
  nothing written — never "no key": no key is generated, stored or imported after a failed read (`@napi-rs/keyring` 2
  throws on a store failure; `null` means only "nothing stored"). The key is never printed, logged or put in an error.
  The check "the keychain is empty" and the store are one step under a per-user key lock (`~/.patty/db-key.lock`, held
  by the OS, so a dead process lets go), the same lock the server takes when it generates a key on first start: another
  process that writes a key in the gap is never replaced, and the import refuses as above. A server whose keychain
  already holds a key never takes the lock. A writer waits up to 60 s for the lock (a keychain may sit on an unlock
  prompt) before failing with a message to try again.
- `db export --to <file>` writes a consistent, still-encrypted snapshot (`VACUUM INTO`, the same mechanism as the
  [backups made before a migration](#backups-made-before-a-migration)), owner-only, never overwriting. It is standalone (no
  `-wal` file) and opens with the same key. It prints the row counts of the accounts and transactions tables (counts only)
  so you can compare them after the move. It opens the database as it is: nothing is migrated or seeded, so the export
  never upgrades your npm database; the container migrates its own copy on first start.

1. **Use a container image at least as new as your npm build.** A database that a newer build migrated is refused by an
   older one ([Refusing an older build](#refusing-an-older-build)). `npx …@latest` runs the newest published build; the
   image's version is checked in step 4, once the key file exists (compose mounts it as a secret). If the image is older,
   pull or build a newer one first (a too-old image refuses the database at startup and changes nothing).
2. **Stop every PATTY client** (Claude Desktop/Code, VS Code), so nothing writes after the snapshot.
3. **Export the key and the data**, in the directory that holds `compose.yaml`. `key export` asks for an administrator's
   e-mail (or username) and password and a confirmation, so run it in a terminal:

   ```bash
   (umask 077; npx @rfc0/patty@latest key export --to ./patty_db_key)
   npx @rfc0/patty@latest db export --to ./patty.snapshot.db
   ```

   If your database is not at the default path, set `DB_PATH` for both commands, as you do for the server.
4. **Put the snapshot into the `patty-data` volume as `/data/patty.db`**, owned by the image's `node` user (uid 1000).
   Compose prefixes the volume name with the project, so use `docker compose`, not a guessed `docker volume` name. This
   creates the volume, then streams the file in through stdin to a throwaway container that runs as that user (the host's `0600` file is read by you, so it works whatever your host uid is, and the container creates its own owner-only copy):

   ```bash
   npm view @rfc0/patty version
   docker compose create
   docker compose run --rm --no-deps --entrypoint node patty -p "require('./package.json').version"
   docker compose run --rm --no-deps -T --entrypoint sh patty \
     -c 'umask 077; cat > /data/patty.db && chmod 600 /data/patty.db' < ./patty.snapshot.db
   ```

   The first two lines compare the newest published version with the image's (step 1). Do the copy on a volume with no database in it yet: it overwrites `/data/patty.db`.
5. **On Linux, `sudo chown 1000 patty_db_key`** (the container's user must own the `0600` file; skip this on Docker Desktop), then
   `docker compose up -d`.
6. **Sign in.**
   - **You already claimed the owner on npm** (you ran `setup` or `auth setup`): no setup code is printed. Log in at
     <http://127.0.0.1:51737/ui/login> with the same e-mail (or username) and password.
   - **You never claimed it:** `docker compose logs patty` shows the setup code; claim it at `/ui/setup`
     ([The setup code](#the-setup-code)).
7. **Verify.** The dashboard shows your accounts and transactions. `db export`'s counts are for the whole database (every user, credit accounts included), while the dashboard is scoped to the signed-in user and its accounts page leaves credit accounts out. With one user and no credit accounts they match exactly; otherwise expect the dashboard to show the same or fewer.
8. **Reconnect the MCP clients to the container.** Create a personal access token at `/ui/access/tokens` and use the HTTP
   config from [`mcp-clients.md`](mcp-clients.md#docker-container-http-on-12700151737). The old stdio config still points at
   the npm database, which is no longer the one in use.
9. **Clean up.**
   - Delete `patty.snapshot.db`.
   - Keep `patty_db_key`, and back it up somewhere other than where the volume's backup goes: with the key beside the data,
     the encryption protects nothing.
   - Keep the old `~/.patty` (and its keychain entry) until you are satisfied, then delete it yourself. Nothing here deletes it.

`scripts/docker-move-smoke.sh` runs steps 3–7 against an image (an npm-style database with a claimed owner and one account), so
the commands above are the commands that are tested — except `key export`, which needs a person at a terminal: the script
writes the same one-line key file itself, and `test/integration/cli/export.test.ts` covers the command.

## Importing a key and a database

`key import` and `db import` are the mirror of the exports above: they put a key and a database snapshot into an
install. Use them to move to another machine, to go from Docker back to npm, to restore a backup, or to move between
installs. Like the exports they are terminal-only (not reachable from MCP, HTTP or a token) and neither one migrates:
the next start migrates the database, after its usual [safety copy](#backups-made-before-a-migration).

**The order is always `key import`, then `db import`, then `setup <client>`.** `db import` needs the key to prove the
snapshot, and `setup` needs the database.

```bash
npx @rfc0/patty@latest key import --from ./patty_db_key
npx @rfc0/patty@latest db import --from ./patty.snapshot.db
npx @rfc0/patty@latest setup <client>
```

- `key import --from <file>` reads the file `key export` wrote: the 64 hexadecimal characters and at most one trailing
  newline, nothing else (a symlink to it is fine, which is how a Docker secret is mounted). It stores the key in the OS
  keychain entry the server reads. It **refuses** when
  - the keychain already holds a key for this install. There is no `--force`: remove the `patty` / `db-encryption-key`
    keychain entry yourself if you mean to replace it (that loses access to a database encrypted with the old key);
  - `PATTY_DB_KEY_FILE` or `PATTY_DB_KEY` is set: those installs read the key from there, not from the keychain;
  - a database already exists at `DB_PATH` and the key does not open it. Without a database, only the format is checked;
    `db import` proves the key against the snapshot.

  The key is never printed, logged or put in an error.
- `db import --from <file>` takes a snapshot written by `db export`. It resolves the key as the server does (key file,
  then env var, then keychain) but never generates one, so run `key import` first, and it **refuses** when
  - a database already exists at `DB_PATH` (move it away yourself to replace it), or `--from` is `DB_PATH` itself (real
    paths are compared, so a symlink does not get around it);
  - the snapshot does not open with that key, or is not a database. Both checks run on a private copy: nothing at `--from`
    or `DB_PATH` is opened or written, and a refusal creates nothing.

  Otherwise it copies the snapshot beside `DB_PATH` into a private staging file (`<DB_PATH>.import-<random>`, `0600`;
  the data directory `0700` if it had to be created) and publishes it with a hard link, which is atomic and refuses a
  `DB_PATH` that exists: `DB_PATH` is never visible empty or half-copied, so a client starting meanwhile cannot open it,
  and an interrupted import leaves at most that staging file, never something at `DB_PATH` that blocks the next one. A
  killed import can leave a `*.import-*` staging file beside `DB_PATH`; it is safe to delete. The staged file is the one
  that is checked, counted and published, so the snapshot changing meanwhile cannot install bytes that were not checked;
  a `-wal` or `-journal` appearing beside the snapshot before the copy ends refuses the import. It then prints the row counts of the accounts and transactions tables, to compare with what `db export` printed.
  The snapshot must be one `db export` wrote: a live database file with a `-wal` beside it would be copied without it.

**Docker to npm.** Stop the container, then export from it and import on the host. The container's key is already on the
host as `patty_db_key`, so only the data needs exporting:

```bash
docker compose stop patty
(umask 077; docker compose run --rm --no-deps -T --entrypoint sh patty \
  -c 'umask 077; node dist/main.js db export --to /tmp/back.db >&2 && cat /tmp/back.db' > ./patty.snapshot.db)
sudo chown "$USER" ./patty_db_key   # Linux only, see below
npx @rfc0/patty@latest key import --from ./patty_db_key
npx @rfc0/patty@latest db import --from ./patty.snapshot.db
```

The outer `umask 077` matters: the host shell creates `./patty.snapshot.db` for the redirection before Docker starts,
so the one inside the container does not reach it. On native Linux the move to Docker handed the key file to UID 1000 so
the container could read it; the `chown` takes it back so `key import` can read it as you (Docker Desktop did not change
the owner, so skip it there).

`scripts/docker-move-smoke.sh` also runs this direction (with the key supplied as a file, since a CI host has no
keychain); the key-into-keychain step is covered by the integration tests with an in-memory keychain.

## Moving from the former name

The product was renamed to PATTY (ADR-035), and the token prefix, the scopes and the cookie name changed with it, so
nothing issued under the old name can authenticate. Migration `0028_reset_sign_ins` therefore empties `access_tokens`
and `client_grants` (a data-rewriting migration: the `.bak` safety copy below is taken first). It names no old value,
so it clears every row whatever it holds. Users, passwords, accounts and transactions are untouched. After upgrading:

- every personal access token is gone: create new ones at `/ui/access/tokens` and update the clients that held them;
- every stdio sign-in is gone: the next tool call prints the sign-in link, or run `npx @rfc0/patty@latest login`;
- browser sessions end with the cookie rename: sign in again at `/ui/login`.

## Backups made before a migration

Before applying a migration that **rewrites existing data** — Phase 1's owner insert is the first — startup
snapshots the database next to itself with SQLite's own `VACUUM INTO`:

```
<DB_PATH>.pre-<migration>.bak        e.g.  ~/.patty/patty.db.pre-0018_auth_identity.bak
```

- It is a consistent snapshot of everything committed at that moment, taken while PATTY holds SQLite's write
  lock and applies the migration in the same transaction — so a process that is already running (even on an older
  release) cannot commit in between and be missing from it, and its writes simply wait or fail with `database is
  locked` for the instant of the upgrade. It is a standalone file (no `-wal`/`-shm` needed). It stays encrypted under the same key, mode `0600`, so it adds no
  exposure — and no value without the key.
- The path is logged to stderr (never the key). It is **not** made for a brand-new database, nor on later starts.
- To roll back: stop PATTY, put the `.bak` back as `patty.db` (delete the live `-wal`/`-shm` beside it), and run
  the previous release.
- Several PATTY processes starting at once (multiple MCP clients) take turns on an OS-level lock
  (`<DB_PATH>.migrate.lock`, a tiny companion SQLite file), so exactly one takes the backup and migrates. The lock
  dies with its holder; the file itself is harmless and is left in place.
- Delete the backup once you've confirmed the upgrade.

## Threat model so far

**Protects against**

- Another machine on your network reading or writing your finances (required mode is forced off loopback).
- **Other local programs and local web apps using the HTTP surface** (a script, a dev server on another port): with the
  default `required`, `127.0.0.1:51737` is behind the same login as everything else — a program on your machine needs a
  session or an access token, not just a connection (ADR-034 §1).
- A web page you visit reaching an auth-disabled instance on `127.0.0.1` — through DNS rebinding or a cross-site
  request (loopback-only `Host`/`Origin`).
- A hostile web page driving your logged-in browser (SameSite + Origin check; forms and JSON alike).
- Guessing credentials online (argon2id, rate limits, one generic error, constant-time unknown-user path).
- Someone claiming an exposed fresh instance before you (the setup code lives only in your logs).
- A leaked database file or backup yielding passwords or sessions (only hashes are stored; the database is encrypted).
- Credentials in logs (cookies, `Set-Cookie` and `Authorization` are redacted, and so is the `code` query parameter of an invite or connect link and the `who` filter of the history, which can be an e-mail, also inside a `next` parameter; passwords, tokens and codes are never
  logged — the one deliberate exception is the setup code's single log line).
- A leaked database yielding usable access tokens (only SHA-256 is stored; the plaintext is shown once).
- A read-only token doing anything but reading (REST route scope, MCP tool scope checked at the edge and again in the tool).
- One token minting or widening another (token management is session-only).
- A token, a script or MCP clearing the change history: it is session-only, with no `/api` route and no MCP tool, and the password is asked again.
- **A token, a script or MCP creating or promoting users**, or a member reaching user management: it is session-only and admin-only, with no `/api` route and no MCP tool; a member is answered as for a page that does not exist, and every invite, reissue, disable, role change and cap change re-asks the admin's password (so a script in a dashboard page cannot do it with the session alone).
- **A leaked invite link** being used *after* the invite is spent, expired or replaced (single use, 72 hours, replaced by a reissue), or guessed (100 random bits, throttled), or read from a `Referer` or a log line (`strict-origin`, the parameter is redacted).
- **A disabled or reset user keeping access** through any credential they already held (sessions, tokens, stdio sign-ins and approved but unredeemed sign-in requests all end in the same write as the disable or reset), or through one issued while that was happening: every issuance (a token, an approved sign-in request, a redeemed sign-in, an invite, a login) writes the user's `credentials_changed_at`, so a disable or reset that read the credentials before it conflicts and re-reads them, in either order.
- **Leaving the instance with nobody to administer it**, including by two admins acting on each other at once.
- **A program that merely runs a PATTY stdio server in your name** (a client config you did not write, a script that spawns it): it gets "not signed in" until *you* approve a
  request in the browser, for the scopes and duration you pick, and you can revoke it any time at `/ui/access/tokens`.
- **A sign-in link used as a lure** (the phishing defence, [above](#phishing-and-its-limits)): the link and code grant nothing by themselves, approval needs your own login *and* your password
  and binds to you, the page names the client and the code, and a request lives 10 minutes and works once.
- A stolen stdio sign-in being replayed over HTTP (it is accepted on the stdio channel only), and a "this session only" sign-in outliving its process (revoked at exit, capped at 12 hours).
- An old or global `npx` build running against a newer database ([Refusing an older build](#refusing-an-older-build)).

**Does not protect against**

- **A leaked access token.** Whoever holds a token has its scopes until it is revoked or expires — there is no IP
  binding or second factor on a bearer. Prefer *read only* where a client does not need to write, give tokens an expiry,
  keep them out of repos (the `ptk_` prefix is easy to scan for), and revoke at once if one escapes. A write token can
  do everything the owner can except manage tokens and log in. Dashboards are HTML you or an agent saved, and their
  scripts run in your browser at `/ui` with your session: a write token (or any agent you let write dashboards) can
  therefore make your *browser* act as you — read your data and call `/api` with your session — whenever you open that
  dashboard. The password prompt on token creation stops it minting a lasting credential, nothing more; treat write access
  to dashboards as access to your logged-in browser, and review a dashboard before opening one an agent wrote.
- **Anyone who can read your files, or run PATTY as you.** The database key and the volume together decrypt everything;
  authentication guards the network surface, not the disk. The `auth` commands are trusted for exactly this reason: they
  open the database with its key, so whoever can run them already holds the data. On one OS account, a program that can run
  PATTY can read the key and the database directly, so the login separates *people and network callers*, not your own
  account's processes. **The stdio sign-in does not change that**: it separates *which user, which scopes and for how long* a
  client acts *through PATTY*; a program running as your OS account can still read the keychain entry (and the database key beside it), or start PATTY with
  `PATTY_AUTH=disabled` against your database. It is not a wall against your own OS account. Back up the key and the volume, but not in the same place, and protect both.
- **Other local programs and local web apps, with auth explicitly `disabled` on loopback.** A web page from another *site* can
  no longer reach it (the `Host`/`Origin` rule above), but any program running as any user on your machine can still
  connect to `127.0.0.1` and act as the owner. That includes a web app served from `localhost` on a *different port*
  (a dev server, a local tool): its `Origin` is loopback, which is accepted on purpose so MCP Inspector
  (`http://localhost:6274`) works. PATTY sends no CORS headers, so such a page cannot read responses, and a
  JSON write is stopped by the browser's preflight — but a simple, body-less cross-origin `POST` is not. That is
  today's behavior and the reason `disabled` is loopback-only; it is why `disabled` is
  an explicit opt-out and not the default.
- **Eavesdropping.** PATTY serves plain HTTP. Across a network, put a TLS-terminating reverse proxy in front
  (and set `PUBLIC_URL`/`TRUST_PROXY`); Phase 3 documents and supports that deployment.
- **Guessing from many addresses.** Failures are counted by sign-in name and network address together, so a stranger
  can't lock the owner out from their own address, but guesses at one name from many addresses are not capped in total.
  The same holds for the password re-asks: a stolen session used from many addresses is not capped in total. One IPv6
  machine can switch between many addresses, each with its own limits. Someone who shares the owner's address (the same
  NAT, or a proxy without `TRUST_PROXY`) can still block it for 15 minutes. PATTY supports private networks only until a
  second login factor exists ([ADR-040](adr/040-exposed-deployments.md)).
- **A restarted process forgetting rate-limit state.** The limiter is in memory.
- **One person reading another's data when you hold the key.** Users are isolated **logically (row by row) inside one encrypted database, not cryptographically**: every owned row carries its user and every read and write goes through that user's scoped dependencies, but there is one database key per instance, and whoever holds the key and the volume (or the `.bak` files beside it) can read every user's data. Admins manage *who can sign in*, not a wall between people and the operator. Some data is shared on purpose: the seeded default categories and bundled dashboards (read-only for everyone) and exchange rates (market data any signed-in user with write scope can refresh).
- **An invite or a password reset handed to the wrong person.** The link and code are bearer secrets for up to 72 hours; whoever claims first becomes that user. Send them privately, and reissue if in doubt (it also ends every credential the user held).
- **The owner of the machine.** `patty users …` and `auth …` run with the database key and need no password; whoever can run them is the operator.
- **Eavesdropping on a token.** A bearer sent over plain HTTP across a network can be read; use TLS (Phase 3 documents the proxy deployment).

## What comes next

Phase 1 (identity), Phase 2 (personal access tokens, scopes, Protected Resource Metadata) and most of Phase 4 (per-user data, admin user management by invitation) are done, and
[ADR-034](adr/034-local-auth-and-stdio-sign-in.md) steps 1 and 2 with them (authentication on by default, the terminal owner claim and
password reset, no never-expiring tokens; the stdio browser sign-in with a chosen expiry, `login`/`logout`, the startup version guard).

| Step / phase | Adds |
|---|---|
| 3 — MCP OAuth | An in-process OAuth 2.1 authorization server so OAuth-capable MCP clients can connect; the documented reverse-proxy + TLS deployment supersedes the loopback-only publish rule. |
