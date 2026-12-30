# Security

## Supported versions

Only the latest version of PATTY gets fixes. Update before you report, if you can:
`npx @rfc0/patty@latest` always runs the newest release, and the [background service](docs/setup.md#run-as-a-background-service)
updates itself, except on Windows, where it does so only when you ask.

## Reporting a vulnerability

Report it privately, never in a public issue:

- with GitHub's **Report a vulnerability** button on the
  [Security tab](https://github.com/RafaelFCarneiro/patty/security), or
- by e-mail to [rfc0patty@gmail.com](mailto:rfc0patty@gmail.com).

Say what you found, the version, how PATTY was running (see below) and the steps to reproduce it. PATTY is maintained
by one person, so there is no promised response time; every report is read.

## How PATTY runs today

The report is easier to judge when it names one of these. Details are in [`docs/setup.md`](docs/setup.md) and
[`docs/auth.md`](docs/auth.md), which also lists what PATTY does and does not protect against
([Threat model](docs/auth.md#threat-model-so-far)).

- **Local.** An AI client starts PATTY with `npx @rfc0/patty@latest` (stdio), with a dashboard and API on
  `127.0.0.1:51737`. Your finances are in an encrypted local database. Sign-in is on by default, the stdio session
  included.
- **Background service.** PATTY keeps running on your computer while no AI client is open (`service install`), so you
  can reach it from your phone or another computer.
- **Private network.** A second, loopback-only listener (`PATTY_PROXY_PORT`) serves MCP to a proxy on a private
  network, such as Tailscale Serve. The main port stays local.
- **Hosted.** The same setup in Docker or on a small cloud VM that you run, on a private network. PATTY supports private
  networks only for now; it is not meant to face the open internet.
