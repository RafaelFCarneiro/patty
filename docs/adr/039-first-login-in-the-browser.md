# ADR-039: The first login can be created in the browser, started by the stdio process

**Status:** Accepted · **Date:** 2026-12-11 · **Deciders:** Rafael · **Revises ADR-034 §5** (bootstrap happens in
the terminal). Feature Design 027 builds it.

## Context

ADR-034 §5 keeps the owner claim in the terminal for two reasons:

- a sign-in link must never itself grant access;
- a setup code must never pass through a chat.

It trusts the terminal commands because they open the database with the key from the OS keychain: "whoever can do
that already controls the data".

Feature Design 026 makes PATTY installable as a plugin, with no terminal. On a new install, the first tool call
still answers "run `npx @rfc0/patty@latest auth setup`". The browser route, `/ui/setup`, needs the setup code, and
that code is printed to stderr, which for a stdio server lands in the client's log files. So a person who never
opens a terminal cannot create the owner.

## Decision

1. **The stdio process may start the owner claim in the browser.** It opens the database with the keychain key,
   exactly as `setup` and `auth setup` do, so it is as trusted as they are. While the owner is unclaimed, a tool
   call, resource read or prompt on a stdio session:
   - issues a fresh setup code (the existing single code, replaced in place);
   - starts a pending sign-in for this session (ADR-034 §3);
   - and opens the owner-setup page in the person's default browser itself.
2. **The setup code never enters the conversation, a URL the server sees, or a process argument.** The process
   writes a small launcher page into a private temporary file (readable only by this OS user). The page redirects
   to `<origin>/ui/setup#code=<setup code>&connect=<user code>`, and the process opens that file.
   - A URL fragment is never sent to the server, so it is not in logs or in a `Referer`.
   - The OS opener and the browser receive only the file's path.
   - The tool result says a page was opened, and carries neither the code nor a link.
3. **One page claims the owner and approves this session.** The page asks for an e-mail (a username before 2026-12-30)
   and a password (typed twice), then shows the ADR-034 §3 consent for the pending sign-in: the client, the user code,
   scope and duration.
   - One submit claims the owner under ADR-033 §7, logs the person in, and approves the grant for them.
   - The password chosen in that same request is the approval's step-up.
   - The person may claim without approving; the session then asks to sign in as usual.
4. **Fallback is today's behavior.** When the page cannot be opened, the message stays ADR-034's "run
   `auth setup`":
   - no HTTP page (`PATTY_HTTP=false`);
   - the opener fails or there is no display;
   - the process is not on the person's machine (`PUBLIC_URL` set).

   `setup` and `auth setup` are unchanged.
5. **No tab storm.** A process opens the page at most once a minute. Calls in between repeat the message, and a
   call after that reopens it with a fresh code, which also handles "nothing opened". The launcher file is
   deleted once the code is used or replaced, and stale ones are removed on start.

## Options considered

- **The setup link with the code in the tool result.** One click, no file. Rejected: the model sees the code, and an
  agent with a browser or fetch tool, or one steered by a page it read, could claim the owner with its own password.
- **The code in the opened URL's query.** Simpler than a launcher file, but the code shows in process arguments
  (other OS users can list them) and in server logs. Rejected in favor of the fragment behind a private file.
- **Create the owner with no code, the first time anyone reaches `/ui/setup` on loopback.** Any local program or
  OS user could win that race. Rejected; ADR-033 §2 already rules out a "first to arrive wins" window.

## Consequences

- A person can go from installing the plugin to a working PATTY without a terminal, once Node.js is installed.
- **One more place a secret is handled:** a private file holding a single-use code for up to 30 minutes. A process
  of the same OS user could read it, but that process can already read the keychain-protected database key's
  surroundings and the client's log files today, so the trust boundary does not move.
- CLAUDE.md § Security gains the exception: the setup code may sit in the launcher file and in the `/ui/setup`
  fragment the stdio process opens, and nowhere else.
- ADR-034 §5's "When the owner is unclaimed, the not-signed-in message points to `setup`" applies only to the
  fallback.
