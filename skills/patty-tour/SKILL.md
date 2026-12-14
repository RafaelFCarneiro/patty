---
name: patty-tour
description: Use when the user wants a tour or walkthrough of the PATTY demo, asks "show me what PATTY can do", or is trying the demo (the `patty-demo` MCP server). Runs the six-step tour on the demo's sample data; on a real PATTY it only explains how to start the demo. Also use when PATTY's tools are missing (its server did not start), to tell the person why and how to fix it.
---

<!-- patty:skill-pointer -->

# Touring the PATTY demo

The tour lives in PATTY itself, in the demo's language.

1. Call the `get_workflow` tool of the `patty-demo` MCP server with `{ "name": "tour" }` (use that one server for the
   whole tour, including the dashboard step).
2. Follow the messages it returns, one step at a time, waiting for the person between steps.

No `patty-demo` server yet? Call the `get_workflow` tool of the `patty` server with `{ "name": "tour" }`: on real data
it returns only how to start the demo. Tell the person that, and run no tour step on `patty`.

## If PATTY's tools aren't available

The PATTY server did not start. The usual cause is Node.js missing or older than 26: PATTY runs with
`npx -y @rfc0/patty@latest`.

- If you can run shell commands, run `node -v` (and `npx -v`) to confirm. Don't install anything yourself.
- Ask the person to install Node.js 26 LTS from https://nodejs.org with the regular installer, then fully quit and
  reopen this app, and ask again.
- If Node 26+ is already there, the server's own error is in this app's MCP or plugin settings or logs; ask the
  person to open them and share what it says.
