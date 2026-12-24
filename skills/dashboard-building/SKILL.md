---
name: dashboard-building
description: Use when the user asks to build, change, extend, or "show me" a dashboard/UI for their PATTY finances. Guides generating a data-less HTML fragment that reads live data from the PATTY API with PATTY.get and saving it with save_dashboard. Also use when PATTY's tools are missing (its server did not start), to tell the person why and how to fix it.
---

<!-- patty:skill-pointer -->

# Building a PATTY dashboard

The guide lives in PATTY itself, so it is always the version that matches the server you are talking to.

1. Pick the PATTY MCP server the dashboard is for: `patty`, or `patty-demo` when you are in the demo tour. Use that one
   server for every call below, so the guide, the contract and the save all come from the same instance.
2. Call its `get_dashboard_guide` tool.
3. Follow what it returns: read the API contract with its `get_api_contract`, then build the fragment and save it with
   its `save_dashboard`.

Do not build a dashboard from memory: the guide holds the hard rules (a dashboard never contains data, it reads it).

## If PATTY's tools aren't available

The PATTY server did not start. The usual cause is Node.js missing or older than 26: PATTY runs with
`npx -y @rfc0/patty@latest`.

- If you can run shell commands, run `node -v` (and `npx -v`) to confirm. Don't install anything yourself.
- Ask the person to install Node.js 26 LTS from https://nodejs.org with the regular installer, then fully quit and
  reopen this app, and ask again.
- If Node 26+ is already there, the server's own error is in this app's MCP or plugin settings or logs; ask the
  person to open them and share what it says.
