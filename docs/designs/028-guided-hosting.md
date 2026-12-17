# Feature Design 028: Guided hosting

**Type:** Feature design · **Design status:** Proposed · **Implementation status:** Not started ·
**Date:** 2026-12-16 (fourth revision: Tailscale's official skill as a companion; the 3a live check) · Builds on
ADR-040 (exposed deployments) and Feature Design 026 (the marketplace), whose "skills are pointers" rule and "every
plugin has an MCP server" check it amends.

## Context

PATTY's purpose is to make hard technical things easy for the person using it. Hosting PATTY beyond one computer
(on the phone, in a hosted AI app such as Muse) means a private network, an always-running server and, for some
people, a cloud account. None of that should need the person to learn Tailscale or a cloud console. Their agent
sets it up with them:

- in plain words;
- asking before each change;
- ending with what they now have, how to undo it, and a check that it is safe.

The guide can't live in PATTY's server: on the cloud path no PATTY runs on the person's computer, and installing one
just to read the guide would be confusing.

## Decision

1. **A second plugin in the marketplace, `patty-hosting`:** skills only, no MCP server. Its skills carry their guide
   content themselves. This is the second stated exception to design 026's pointer rule, for the same reason as the
   "tools aren't available" section: the guide runs before, or without, a PATTY server. The `patty` plugin's skills
   stay pointers.
   - **The marketplace's rule changes with it.** Today CI (`check-agreement.mjs`) and CLAUDE.md require every plugin
     to carry both MCP files. New rule: a plugin carries both MCP files (in agreement) or neither. Neither means a
     skills-only plugin, and one file without the other still fails. Both manifests stay required for every plugin.
   - **The pointer check runs per plugin.** `patty`'s skills are pointers plus the shared "tools aren't available"
     section. `patty-hosting`'s skills follow the guide's rules (Decision 4), checked as Decision 6 says.
2. **Who can connect.** A private network only serves clients that can join it:
   - the person's own devices with Tailscale installed, running a client that connects to a remote MCP server by URL;
   - hosted agents that join the tailnet as a device of their own. Muse offers this: its VM joins as a client-only
     device that the person approves, and the access rule limits it to PATTY's one port.

   Hosted apps that can't join a tailnet (Claude on the web and phone, ChatGPT) wait for ADR-033 Phase 3 and a public
   address. The guide says so up front. **The person's phone gets MCP access only, no dashboards:** `/ui` is never
   served through the proxy (ADR-040, Out of scope).
3. **One skill per target.** The first version has two:
   - **`patty-host-here`:** the person's computer.
     1. The owner exists. On this computer it usually does already, from the stdio first run (027). If not, the
        browser first login comes first.
     2. Install Tailscale with its own installer; the person signs in. Turn on HTTPS certificates in the tailnet,
        after rule 4.1's warning about public certificate logs. Tailscale's own skill helps here when it is available
        (Decision 5).
     3. `patty service install --public-url <the machine's Tailscale address>` (ADR-040 §4). The proxy port defaults
        to 51739 (`--proxy-port`), and `TRUST_PROXY` stays the proxy listener's `loopback` default. It stops and
        explains when the owner is missing, and on Linux asks about lingering and the key file (`--linger`,
        `--no-linger`, `--key-file`): the skill relays those questions, never answers them. The proxy listener opens
        because the owner exists (ADR-040 §2).
     4. `tailscale serve` to the proxy port, never to the main port.
     5. One access rule: the AI client's device reaches only this computer, on port 443.
     6. A read-only token for the AI client, created in `/ui` on this computer (main port).
   - **`patty-host-gcp`:** a Google Cloud e2-micro VM.
     1. A dedicated project and a budget alert first, before anything that can cost money.
     2. The VM in a free-tier region, with a standard disk and the Standard network tier. **Outbound access costs
        something:** with no external IPv4, the VM can't reach Tailscale or pull the image without Cloud NAT, which is
        billed. An external IPv4 with every inbound port closed is billed too. The summary (rule 4.1) names the
        chosen option and its monthly price, checked against Google's price list on the day, and the guide picks
        the cheaper one.
     3. PATTY's Docker image (ADR-032) started with `PATTY_PROXY_PORT` set, its main port published only to the VM's
        loopback. Until the owner exists, only the main port opens (ADR-040 §2).
     4. The owner is claimed through an SSH tunnel to the VM's loopback main port (the setup code's page). A
        read-only token for the AI client is created the same way, in `/ui` through the tunnel. Never through
        Tailscale.
     5. **Tailscale runs as a second container in PATTY's network namespace** (`network_mode: service:patty`), so it
        shares the container's loopback and reaches the proxy port there. The proxy port is never published to the
        VM. The person signs in to Tailscale through the login link in that container's log; no auth key is
        created or pasted. A restart of PATTY opens the proxy listener; then `tailscale serve` to the proxy port.
     6. The database key kept apart from the database, and an encrypted backup.
4. **The guide's rules,** the same in every skill:
   1. **A plain summary before anything:** what will be set up, where the data will live, who can reach it, what it
      costs (including the free-tier traps), and how to undo it. It also says that turning on HTTPS publishes the
      machine's and tailnet's names in public certificate logs, so a neutral machine name is wise. The person agrees
      before the first step.
   2. **One step at a time:** what and why in one sentence, then the person's approval. The agent does the step when
      it has a tool; otherwise it gives click-by-click instructions and waits.
   3. **Secrets never pass through the conversation.** PATTY passwords and tokens are typed into PATTY's pages;
      Tailscale and cloud sign-ins happen in the providers' own apps or pages.
   4. **Least privilege:**
      - a separate cloud project;
      - provider access only for the steps that need it;
      - the AI client's device limited by the network rule to PATTY's one port;
      - a read-only PATTY token for any AI client, created by the person in `/ui` on the main port. The proxy listener
        refuses writes anyway until ADR-040 §7's conditions hold (sandboxed dashboards, still open; deletes bound to
        a preview, met since `feat/delete-preview`; records marked untrusted, met since #363), and it never accepts a scripted dashboard
        (ADR-041 §6). After that, write access is offered only when the person asks for it.
   5. **Never offered:** a setup on the open internet (Tailscale Funnel, a public IP, a public URL), until ADR-033
      Phase 3 and a second login factor exist. If asked, the guide says why not.
   6. **The end:**
      - connect the client to the new address;
      - run `check_hosting` through that remote connection (over stdio it reports the configuration only) and
        explain each item. Through Tailscale Serve, `public_url` reads "This request arrived through PUBLIC_URL";
        any other wording there is a step to look at;
      - leave a "what you have now" summary: the address, which devices reach it, the token's expiry, how to revoke
        it, and how to remove everything.
5. **Provider tools: official only, and PATTY's rules come first.**
   - On GCP, the skill suggests Google's official Compute Engine MCP server, a remote server with OAuth and IAM,
     whenever the person's client can add one. Every call that creates or changes something is still approved one
     step at a time.
   - For Tailscale there is no official general-purpose MCP. Community servers would hold a key that controls the
     person's network, so the guide doesn't suggest them.
   - **Tailscale's official skill is a companion, never a dependency.** Tailscale publishes an agent skill
     (`tailscale/tailscale-skill`, a public alpha, not officially supported) covering installing and signing in, the
     CLI, grants, Serve, Funnel and connectivity diagnostics. When it is available to the person's agent, the hosting
     skills use it for the general Tailscale steps: installing and signing in, turning on HTTPS certificates, writing
     the access rule in the current grants syntax, and finding out why a device can't connect. When it isn't, the
     hosting skill's own short instructions cover those steps, and the person does them in Tailscale's app and
     console. The hosting skill never asks the person to install it.
   - **PATTY's steps and rules stay in PATTY's skill,** whatever a provider's skill says: Serve to the proxy port,
     never the main port; the access rule limiting the AI client's device to port 443; the read-only token; the
     `check_hosting` ending; and never Funnel or anything else on the open internet (rule 4.5). The hosting skill
     states that its rules take precedence.
   - **Not bundled.** The marketplace doesn't copy or vendor a provider's skill. Keeping an alpha copy in step with
     a product that changes often is not ours to do.
6. **Checks in the marketplace's CI:** each hosting skill has the rules' six sections, in order, names `check_hosting`
   as its last step, contains no secret-looking values, and states that its rules take precedence over a provider's
   skill.

## Out of scope

- Other clouds, a home device (Raspberry Pi, NAS) and setups on the open internet: later targets, each its own skill.
- Hosted AI apps that need OAuth to connect (Claude on the web and phone): after ADR-033 Phase 3.

## Plan

1. **ADR-040**, branches 1–3 (strict arguments and the proxy rule; the proxy listener and its owner rule; service
   mode and `check_hosting`).
2. **Rafael's pilot:** his computer + Tailscale, by hand, following `patty-host-here`'s draft. It sets the wording
   and finds the missing steps. It also confirms on real browsers and clients that local `/ui` sign-in still works
   with the service running. Already shown by the live check on branch 3a (#363), with Muse on its own tailnet
   device: the proxy serves MCP only, its tool list is read-only, writes are refused, and Tailscale Serve forwards
   the host `check_hosting` compares. Still to try: the access rule limiting the Muse device to port 443, and
   Tailscale's skill as the companion for the Tailscale steps.
3. **The marketplace:** the `patty-hosting` plugin with both skills, the "both MCP files or neither" rule, the
   per-plugin skill checks and the CLAUDE.md change.
4. **The GCP target**, tried end to end on a fresh Google account.
5. **ADR-040 §8–9 and ADR-041** (sandboxed dashboards; scripted ones saved only on this computer), when write
   access for remote AI clients is wanted.

## Implementation prompts

Written per branch when each starts, from ADR-040 and this design.
