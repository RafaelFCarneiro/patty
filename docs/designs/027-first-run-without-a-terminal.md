# Feature Design 027: First run without a terminal

**Type:** Feature design · **Design status:** Accepted · **Implementation status:** In progress ·
**Date:** 2026-12-11 · Builds ADR-039 (revises ADR-034 §5). Completes Feature Design 026 (the marketplace): both
ship together.

## Context

With the plugin (026), a new user installs PATTY with clicks in Claude Desktop, or two commands in a developer
client. Node.js must be on the machine. Then the first question to Claude hits "Owner not set up yet? Run
`npx @rfc0/patty@latest auth setup`". That one command is the last thing between the plugin and a person who never
opens a terminal.

The encryption key is already generated on first start. The sign-in (read or read-and-write, and how long) is
already done in the browser.

## The journey

1. Install the plugin, then ask Claude anything about money.
2. The answer: *"PATTY: let's create your login. A page opened in your browser: enter your e-mail and choose a password
   there, then ask me again."*
3. The page: e-mail (a username before 2026-12-30), password twice, and below it "Connect Claude Desktop (code
   ABCD-EFGH)" with scope and duration (ADR-034 §3–4). One button: **Create login and connect**.
4. Ask again: the call goes through. A restart signs in silently until the chosen duration ends.

## Decision (mechanics; the rules are ADR-039)

1. **Where it plugs in:** the stdio sign-in path that today appends `STDIO_MESSAGES.ownerUnclaimedHint`
   (`logic/auth/message.ts`, the stdio sign-in interpreter). When the owner is unclaimed and a page can be opened,
   that path:
   - issues the setup code (`issueSetupCode`, the existing single code);
   - starts the pending grant it already starts;
   - writes the launcher;
   - opens it;
   - answers `STDIO_MESSAGES.setupOpened`.
2. **Opening the browser** is a shell concern in `diplomat/` (a port in `controllers/deps.ts`):
   - the OS opener (`open` on macOS, `xdg-open` on Linux, `explorer` on Windows), spawned without a shell, with only
     the file path as argument;
   - "can open" is false with `PATTY_HTTP=false`, with `PUBLIC_URL` set, or on Linux without `DISPLAY` or
     `WAYLAND_DISPLAY`;
   - a failed spawn falls back to the ADR-034 message.
3. **The launcher file:**
   - lives in a per-user temporary folder (mode `0700`) and is itself mode `0600`;
   - redirects with `location.replace` to `<origin>/ui/setup#code=…&connect=…`;
   - is deleted after a successful claim, when replaced, and at start when stale (older than the code's 30 minutes).
4. **The page** (`/ui/setup`, existing route):
   - reads the fragment, removes it from the address bar (`history.replaceState`), and keeps the code in the form;
   - shows the consent block when `connect` names a pending grant, and loads it through the existing connect lookup;
   - all text comes from the i18n table (en, pt, es);
   - without a fragment, it stays today's page, where the code is typed in.
5. **The submit:**
   - one POST runs the existing claim flow, then, if the consent block was shown and not unticked, the existing
     grant approval bound to the new owner, with the just-set password as step-up;
   - both are written in one effect run, so neither is half-done;
   - a used or replaced code answers "A newer setup page was opened; use that tab, or ask Claude again for a new
     one";
   - a refused submit shows the form again with the box, access and duration as posted (an unreadable or no longer
     offered value falls back to the pre-selection).
6. **Rate:** a stdio process opens at most once a minute (in-memory timestamp). Calls in between answer
   `setupOpened`; the next one after that reopens with a fresh code. A call for a different sign-in request (the
   first expired) or origin within the minute falls back to the ADR-034 message, since the open tab serves the old one.

## Implementation notes

Decided while building (`feat/first-run-in-browser`), none changing a decision above:

- **The handover is a POST.** The page's script (`ui/setup.js`, the only script; the setup page's policy adds
  `script-src 'self'`) clears the fragment and posts both codes (`intent=launch`). The server checks the code without
  spending it, looks the request up for the owner (`findConsent`) and renders the form with the code hidden and the
  consent block. An unusable code is a miss on a per-address limiter, like `/ui/connect`'s lookups.
- **The protocol, not the session, opens the page.** `check_owner` answering "unclaimed" with a page and a request asks
  `open_setup`; `setup_opened` says `opened`, `already_open` or `cannot_open` (the fallback). `discard_setup` deletes
  the launcher when the owner is found claimed, on sign-in and at close.
- **The page speaks the browser's language** (`Accept-Language`, en/pt/es), since nobody is signed in to have an
  instance locale. All its text, the typed-code page's included, is in one table (`diplomat/http/setup-text.ts`).
- **Password twice everywhere.** The typed-code page asks for it twice too; one form, one schema.
- **Approved → a "done" page; claim only → the dashboards**, as before.

## Out of scope

- Shipping without Node.js (a standalone build or a Claude Desktop extension).
- Password reset without a terminal.
- The demo without a terminal.

Each is its own design when needed.

## Plan

One branch, `feat/first-run-in-browser`, off `main`. It is independent of `feat/setup-plugins` and merges first.
Then `feat/setup-plugins` (with its README written for this journey), then the marketplace, then the npm release is
approved.

## Implementation prompt

```
feat/first-run-in-browser — Feature Design 027 and ADR-039 (both uploaded; add them as
docs/designs/027-first-run-without-a-terminal.md and docs/adr/039-first-login-in-the-browser.md, status In progress /
Proposed→Accepted). Read first, in full: ADR-033 §2 §7, ADR-034 (all, §2–5 above all), docs/auth.md, docs/auth-flows.md,
src/models/auth/message.ts, src/logic/auth/message.ts, src/composition/auth.ts (issueAndAnnounceSetup), the stdio
sign-in interpreter, src/controllers/auth/owner.ts, the /ui/setup and /ui/connect routes and pages.
1. Model and messages: STDIO_MESSAGES.setupOpened (no code, no link); the page's new texts in the i18n tables.
2. Port (controllers/deps.ts) + diplomat implementation: canOpenBrowser(config, env) and openLauncher(origin,
   setupCode, userCode) — the private launcher file and the OS opener spawned without a shell (file path only).
3. The stdio path while the owner is unclaimed: issue the setup code, keep the pending grant, open, answer
   setupOpened; at most once a minute per process; fallback to today's message when the page cannot be opened.
4. /ui/setup: read and clear the fragment; the consent block for the pending grant; one POST that claims and approves
   in one effect run (pure decision in logic/auth); the "newer page" refusal.
5. Launcher cleanup: after a claim, when replaced, and stale files at start.
6. CLAUDE.md § Security (and .github/copilot-instructions.md): the setup-code exception of ADR-039.
Tests: the stdio path (opens once, repeats the message within a minute, reopens after, falls back for each "cannot
open" case and a failed spawn); the launcher (mode 0600, redirect target, never the code in argv: assert the spawn
arguments); the page (fragment read and cleared, consent shown only for a pending grant); the POST (claim + approve in
one run, claim-only when unticked, used/replaced code refused, an already-claimed owner refused 409); the message
never contains the code (unit, across every STDIO_MESSAGES entry); i18n guard.
Docs: docs/auth.md (first setup: the browser route first, the terminal as fallback), docs/auth-flows.md (the new
sequence), ADR-034 §5 annotated "revised by ADR-039", design 027 status.
Gate: npm run lint && npm run typecheck && npm run test:all && npm run build && npm run format:check
(the root-only write_failed case in test/unit/diplomat/client-config/clients.test.ts is expected).
Squash title: feat(auth): the first login is created in the browser, with no terminal
### Finish: the Definition of Done (CLAUDE.md), /patty-review (feature-sized), deviations and known limits.
```
