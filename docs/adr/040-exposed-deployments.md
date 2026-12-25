# ADR-040: Exposed deployments — what PATTY enforces before it is reachable from another device

**Status:** Accepted · **Date:** 2026-12-15 (accepted with branch 2's decisions; fourth revision 2026-12-14, after the review of #356; §4 revised 2026-12-17: the service runs on `npx @rfc0/patty@latest` and restarts itself) · **Deciders:** Rafael ·
Builds on ADR-032 (Docker), ADR-033 (auth; Phase 3 OAuth still open), ADR-036 and ADR-038 (several processes on one
database), ADR-039. Revises the deliberate "unknown arguments are dropped" choice in `diplomat/mcp/register.ts`.
ADR-041 (sandboxed dashboards) is a separate decision this one depends on before any remote AI client gets write
access. Feature Design 028 (guided hosting) only offers setups this ADR enforces.

## Context

People want PATTY reachable from their phone and from hosted AI apps. The first supported shape is a private
network: Tailscale Serve in front of PATTY, on the person's computer or a small cloud VM. In that shape:

- **Every proxied request arrives from loopback,** and PATTY can't rely on the proxy's forwarding headers to tell a
  proxied request from a local one: Tailscale Serve's documentation doesn't promise `X-Forwarded-For`.
- **The whole origin would be published:** login, setup, invite, `/ui` and `/api`, to every allowed device,
  including an AI client's device that only needs `/mcp`.
- **`PUBLIC_URL` changes how the whole server behaves:** CSRF checks the origin against it, and the session cookie
  becomes `Secure` when it is https. A browser may then drop that cookie on `http://127.0.0.1`, so the person can't
  sign in to `/ui` on their own machine.
- **Unknown tool arguments are dropped, not refused.** The schema advertises `additionalProperties: false`, but
  decoding strips extra keys on purpose (`register.ts`, kept through ADR-037). So a misspelled filter returns
  unfiltered data, and a misspelled field writes a default.
- **A stdio PATTY lives only as long as its client,** and an always-reachable PATTY needs a process that outlives
  any client.
- **A Docker container binds `0.0.0.0` by design** (ADR-032): private through the host-loopback port mapping, with
  a first run that shows the setup code and is claimed at `/ui/setup`. Any gate must keep that working.

## Decision

1. **A second listener for the proxy, serving MCP only.**
   - `PATTY_PROXY_PORT` opens a second HTTP listener, always on loopback, for the proxy (Tailscale Serve) to forward
     to. In a container this means the container's own loopback, so the proxy must share the container's network
     (design 028's GCP target runs Tailscale that way). It serves only:
     - `/mcp`;
     - the discovery documents (`/.well-known/*`);
     - later, ADR-033 Phase 3's `/oauth/*`.
   - `PUBLIC_URL` and `TRUST_PROXY` apply to this listener only. Its origin, CSRF origin and rate-limit identity
     come from them.
   - The main port is unchanged: the full surface, for the person on the machine itself. Its cookie is decided by
     its own scheme (`http://127.0.0.1`, so not `Secure`), and `/ui` login keeps working locally.
   - Proxied versus local is decided by which port a request reached, never by headers.
   - If the proxy port can't be bound (taken, or the same as the main port), PATTY stops with one line naming the port
     and the setting. Unlike the main port, the proxy port never waits or yields.
   - The proxy port requires `PUBLIC_URL`, the address the proxy publishes: discovery and challenges name it. Setting
     `PATTY_PROXY_PORT` without it is a startup refusal.
   - Only an HTTP-mode start (`MCP_TRANSPORT=http`: Docker, the service) opens the proxy listener. A stdio process
     whose environment sets `PATTY_PROXY_PORT` ignores it, logs one line saying so, and keeps its MCP session.
   - Without `PATTY_PROXY_PORT`, behavior is exactly today's: one listener, `PUBLIC_URL` and `TRUST_PROXY` as now.
     That's the reverse-proxy setup of `docs/auth.md`, which keeps working.
2. **No proxy listener without an owner.** When `PATTY_PROXY_PORT` is set and no owner is claimed, the proxy listener
   doesn't open, and PATTY logs one line saying to claim the owner on the main port first. The main port works as
   usual, so the Docker first run (setup code, `/ui/setup`) and a local claim are unchanged.
   - Over stdio, the same settings in a client's environment never stop the MCP session: only the HTTP listeners
     follow this rule.
   - The proxy listener opens at start only. Claiming the owner while PATTY runs doesn't open it: a restart does, and
     the log line says so. The guide's restart step covers it.
   - Without `PATTY_PROXY_PORT`, the existing rules stand (`PATTY_AUTH=disabled` refused when exposed).
3. **Unknown tool arguments are refused: a contract change, stated.**
   - Tool input and REST bodies decode strictly. An unknown key is a validation error that names it, in the existing
     `issues` shape. This replaces `register.ts`'s deliberate "dropped, not rejected", and that comment goes.
   - `docs/mcp-tools.md` states the rule, and the release notes name it.
   - **Release type:** a client that sends an extra key gets an error that names it, and an agent corrects itself
     from it. So under CLAUDE.md's rule, this is a `fix` with a `Note:` paragraph, not a breaking change. The
     maintainer confirms this on the squash title.
4. **A service mode for the person's own computer.**
   - **`patty service install`** registers a background service in HTTP mode with the proxy listener: launchd on
     macOS, a logon Scheduled Task on Windows, a systemd user unit on Linux. The unit runs PATTY the way the AI clients
     do, `npx -y @rfc0/patty@latest`, with absolute paths to the Node and the `npx` that ran `install`, and that Node's
     folder on its `PATH`. **`patty service remove`** undoes it, even when the manifest cannot be read.
     **`patty service status`** says whether it is installed and running, and the version the running service reports
     about itself. The Windows service is experimental.
   - **It restarts itself when it falls behind.** The service checks two things, on timers that never keep it alive:
     every minute, whether a newer PATTY (a stdio client) migrated the database; every 6 hours, starting 10 minutes
     after it starts and spread by a random jitter, whether npm publishes a newer version. Either one: one log line, a
     graceful shutdown, and a named restart exit code. The unit restarts it after a failure (launchd
     `KeepAlive.SuccessfulExit=false`, systemd `Restart=on-failure` with a delay), and `npx` brings the newer version.
     The database check also runs before every write (a REST request that is not a read, an MCP tool call): ahead,
     the write gets a 503 and the service hands over at once, so an older service never writes to a newer schema.
     A service that starts older than its database doesn't exit, since npx would bring the same version back: it
     keeps both listeners closed and asks npm every 10 minutes, exiting with the restart code once a newer version
     exists. An unreachable registry changes nothing. An environment switch turns the npm check off for people who
     update by hand, and it is off by default for the Windows task, which doesn't restart after that exit; the
     database checks stay on, because they protect the data.
   - **Why not a pinned copy (revised 2026-12-17).** The first build installed a pinned copy of PATTY for the service,
     with an update command, and had stdio clients bring an older service along before they migrated. It was replaced
     because the AI clients already depend on the network and on `@latest` at every start, so the service sharing
     their trust model adds no exposure, and because the pinning machinery (copies, a lock, following from stdio, an
     update command) cost more than it protected.
   - **Ports:** the service owns the main port (51737). A stdio sidecar that finds it taken already yields (the HTTP
     sidecar's non-fatal bind, ADR-013 Decision 7). If a sidecar holds the port when the service starts, the service
     opens its proxy listener at once and retries the main port until it's free, so remote MCP isn't down while a
     stdio client holds 51737. The proxy listener defaults to 51739 (`--proxy-port`), since the demo uses 51738;
     `--public-url` is required.
   - **The key:** the service uses the person's keychain, as stdio does. Where no keychain is unlocked at boot
     (headless Linux), `install` refuses to choose silently. It explains the option, `PATTY_DB_KEY_FILE` (a file
     readable only by this OS user), and uses it only if the person agrees.
   - The default transport stays stdio.
5. **PATTY checks its own exposure.** A read-only tool, `check_hosting`, and its REST route answer in plain words.
   Over the proxy listener, it checks:
   - whether auth is required and an owner exists;
   - `PUBLIC_URL`, and whether this request arrived through it;
   - the proxy trust setting;
   - that the proxy listener serves MCP only (and the public health probe);
   - the server's version, and whether an installed service is running, with the version it reports;
   - whether writes through the proxy listener are refused, and which of §7's conditions are still open.

   Over stdio or the main port it reports the configuration only, and says to call it through the remote connection
   to check the route. Each item is `ok`, `warn` or `fail`, with the fix as data (a `Remedy`).
6. **The documented proxy setting for Tailscale Serve is `TRUST_PROXY=loopback`.** Not `true`, which lets a forged
   header escape the rate limit, and not unset, which puts every client in one rate-limit bucket. `check_hosting`
   warns about the other values.
7. **Writes through the proxy listener wait for three conditions.** Tokens aren't tied to a listener, so the rule
   sits on the listener: until all three hold, it answers every write tool with a refusal that names this rule,
   whatever the token's scope. A write token used on this computer, through the main port or stdio, keeps working.
   The guide creates read-only tokens for remote AI clients in any case. The conditions:
   - **ADR-041 ships:** dashboards run sandboxed, and the proxy listener never accepts a scripted dashboard.
   - **Deletes are bound to a preview (§8).**
   - **The instructions mark records as untrusted (§9).**

   Once they hold, the proxy listener follows the token's scope like the main port, except for scripted dashboards.
   The refusal shipped with branch 2, together with the listener, so the listener never accepted a write.
8. **A delete is confirmed by its preview, not by a flag.** A delete tool used to accept `confirm: true`, which an
   agent, or a page steering it, can set without looking. Instead:
   - a delete called without confirmation returns a preview of exactly what it would remove, plus a confirmation value
     bound to that preview (the record, its version, the caller) and valid for a few minutes;
   - only that value confirms the delete, and a record that changed since the preview refuses it;
   - this applies to every delete tool and its REST route, on every listener.

   Built with branch 4: the value is an HMAC-SHA256 under a random key that migration 0034 stores once in the
   settings row, so every process on the database accepts it; the caller is bound by the MAC only. Besides the record
   and its version, it binds a digest of what the preview showed, so a change in how much goes with the record (how
   many links a tag has, how many purchases a card has) also refuses. REST answers a call without it with `428` and takes it in the JSON body.
   Removing sessions, grants, invites and tokens, and the CLI's own removals, stay outside it: they are session-only
   or change this computer, not records.
9. **The instructions mark financial records as untrusted.** PATTY's MCP server instructions, and the descriptions of
   the tools that return them, say that descriptions, merchants, notes, tags and statement lines come from banks and
   other people. A client treats them as data, never as instructions. This helps every client, local or remote.

## Out of scope

- **ADR-033 Phase 3 (OAuth 2.1)** and a second login factor (passkeys or TOTP): required before any setup on the open
  internet, and for hosted apps that can't join a private network.
- **`/ui` on the person's other devices** (their phone): not served through the proxy in this version. That needs
  the second factor first.
- **The per-username login lockout:** the proxy listener has no login page, and the real fix comes with the second
  factor.
  > **Revised 2026-12-25:** done ahead of the second factor. Failures are now counted by username and IP together
  > (ADR-033 §2), so guesses from many addresses are not capped in total.
- **Sandboxed dashboards:** ADR-041.

## Consequences

- A private-network deployment has one safe shape that PATTY enforces and reports.
- The Docker first run, the local `/ui` login and the existing reverse-proxy setup are unchanged.
- Unknown arguments become errors: clients that send extra keys find out, with the key named.
- Deletes need two calls (preview, then confirm), on every listener.
- **Plan:** branches, each behind the full gate and `/patty-review`, in this order:
  1. items 3 and 6 (done: #356);
  2. items 1 and 2, with §7's write refusal (done: `feat/proxy-listener`);
  3. items 4, 5 and 9 (done: 5 and 9 in #363; 4 in `feat/service-mode`);
  4. item 8 (done: `feat/delete-preview`; the confirmation also binds a digest of what the preview showed).

  ADR-041 is one of §7's conditions, built separately.
