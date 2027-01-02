---
name: patty-review
description: Runs PATTY's full review of the current branch — architecture, quality, tests, product surface and docs verifier agents, plus the runtime one for UI, HTTP and authentication changes, in parallel — and merges their findings into one review and one unified fix prompt. Use before pushing a feature-sized change and before merging any PR.
---

# PATTY review

Review the branch checked out in the working tree against `origin/main`.

## 1. Branch hygiene

- `git --no-optional-locks log --oneline origin/main..HEAD` shows only this branch's commits; if a squashed
  predecessor's commits are still underneath, stop and ask for `git rebase --onto origin/main <predecessor's last commit>` (`docs/process/workflow.md` § Working in worktrees), never a plain rebase.
- `git --no-optional-locks status --short` must be clean; otherwise stop and ask for the intended changes to be
  committed before running this review, so every verifier sees them in `git diff origin/main...HEAD`.
- Never fetch, check out or commit in the person's working tree from a review.

## 2. Verifiers, in parallel

Dispatch these agents (`.claude/agents/`), each on `git diff origin/main...HEAD`:

- `patty-architecture-reviewer`
- `patty-quality-reviewer`
- `patty-test-reviewer`
- `patty-surface-reviewer`
- `patty-docs-reviewer`
- `patty-runtime-reviewer`, when the diff touches `ui/`, `src/diplomat/http/` or authentication; give it the
  design and the hand-back's known limits, when there are any

Run the first five, and the runtime one under its condition. A docs-only diff (every changed file is Markdown, none
under `skills/` or `ui/`, which ship in the package) may run only the docs and quality reviewers; the hand-back then
names the skipped verifiers as a deviation.

If the PR has review comments or review summaries, also dispatch `patty-review-triage`.

## 3. Your own reading

The agents check rules. You also check **fit**: does the change do what its design or prompt asked, no more, and does
old behavior stay unchanged unless the design says otherwise? Read the design and the prompt, then the diff.

## 4. One review, one prompt

Merge the findings, drop duplicates, and verify each one against the code before keeping it (agents can be wrong).
Write:

1. **Fit with the goal** — a table: what was asked → status.
2. **What's right** — briefly; it tells the implementer what to keep.
3. **Should change** — each finding with `path:line`, why it matters and the fix. Blocking first.
4. **Nits and known limits** — safe to leave; write the limits down. Never a clear-guidance finding.
5. **Comments** — keep/remove table for new comments.
6. **One fix prompt** — every change in one prompt, ending with the gate
   (`npm run lint && npm run typecheck && npm run test:all && npm run build && npm run format:check`).
7. **Merge** — the squash title, the release it gives, and the live check after release.
8. **For the maintainer to decide** — old unclear messages and anything proposed to wait; "none" when empty.

Apply `docs/process/workflow.md` § When to stop: when only bounded edge cases remain, recommend merging with replies.

A clear-guidance finding (`CLAUDE.md` § Rules › Product surface, *Clear guidance*) is blocking: never drop it as a
nit, a known limit or a wording matter, and no stop rule turns it into a reply.
