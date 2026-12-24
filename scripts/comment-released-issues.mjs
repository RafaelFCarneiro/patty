#!/usr/bin/env node
/**
 * Comments "Released in <version>" on each Linear issue that a released PR body names on a "Fixes" or "Part of" line.
 *
 *   node scripts/comment-released-issues.mjs <version> [--dry-run]
 *
 * LINEAR_API_KEY is required unless --dry-run. GITHUB_TOKEN is used to read the PR bodies when set.
 * Node built-ins only: the release job runs it without installing dependencies.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const REPOSITORY = 'RafaelFCarneiro/patty';
const PACKAGE_NAME = '@rfc0/patty';
const TAG_PREFIX = 'patty-v';
const DRY_RUN_FLAG = '--dry-run';
const LINEAR_URL = 'https://api.linear.app/graphql';
const REQUEST_TIMEOUT_MS = 30_000;
const VERSION_FORMAT = /^\d+\.\d+\.\d+$/;
const SQUASH_PR_NUMBER = /\(#(\d+)\)$/;
const ISSUE_LINE = /^(Fixes|Part of)\b/;
const ISSUE_ID = /\bPATTY-\d+\b/g;
const COMMENT_MUTATION = 'mutation ($input: CommentCreateInput!) { commentCreate(input: $input) { success } }';
const USAGE = `Usage: comment-released-issues.mjs <X.Y.Z> [${DRY_RUN_FLAG}]`;
const MISSING_KEY = `LINEAR_API_KEY is not set (use ${DRY_RUN_FLAG} to run without it)`;

export const parsePullNumber = (title) => SQUASH_PR_NUMBER.exec(title)?.[1] ?? null;

export const findIssueIds = (bodies) => {
  const lines = bodies.flatMap((body) => body.split('\n')).filter((line) => ISSUE_LINE.test(line));
  return [...new Set(lines.flatMap((line) => line.match(ISSUE_ID) ?? []))];
};

/** A digest of issue and version, laid out as a UUID v4 (the only id format Linear accepts). */
export const buildCommentId = (issue, version) => {
  const hex = createHash('sha256').update(`${issue}@${version}`).digest('hex');
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
};

const buildCommentBody = (version) =>
  `Released in ${version}\n\n` +
  `[GitHub release](https://github.com/${REPOSITORY}/releases/tag/${TAG_PREFIX}${version}) · ` +
  `[npm](https://www.npmjs.com/package/${PACKAGE_NAME}/v/${version})`;

const listPullNumbers = (git, version) => {
  const tag = `${TAG_PREFIX}${version}`;
  const previousTag = git(['describe', '--tags', '--abbrev=0', `--match=${TAG_PREFIX}*`, `${tag}^`]);
  const titles = git(['log', '--format=%s', `${previousTag}..${tag}`]).split('\n');
  return { range: `${previousTag}..${tag}`, numbers: titles.map(parsePullNumber).filter(Boolean) };
};

const readPullBody = async (number, { env, fetch }) => {
  const authorization = env.GITHUB_TOKEN ? { authorization: `Bearer ${env.GITHUB_TOKEN}` } : {};
  const response = await fetch(`https://api.github.com/repos/${REPOSITORY}/pulls/${number}`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'patty-release-comment', ...authorization },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Reading PR #${number} failed: HTTP ${response.status}`);
  return (await response.json()).body ?? '';
};

const sendComment = async ({ issue, version, key, fetch }) => {
  const input = {
    id: buildCommentId(issue, version),
    issueId: issue,
    body: buildCommentBody(version),
    doNotSubscribeToIssue: true,
  };
  const response = await fetch(LINEAR_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: key },
    body: JSON.stringify({ query: COMMENT_MUTATION, variables: { input } }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const payload = await response.json().catch(() => null);
  if (response.ok && !payload?.errors && payload?.data?.commentCreate?.success === true) return;
  const messages = payload?.errors?.map((error) => error.message).join('; ') || 'commentCreate did not succeed';
  throw new Error(`HTTP ${response.status}: ${messages}`);
};

/** Resolves to whether the comment was posted; the key never reaches the log. */
const postComment = async (target, { log, logError }) => {
  try {
    await sendComment(target);
    log(`Commented on ${target.issue}`);
    return true;
  } catch (error) {
    logError(`${target.issue}: ${String(error.message).replaceAll(target.key, '***')}`);
    return false;
  }
};

const describeDryRun = (issues, version) =>
  issues.map(
    (issue) => `Would comment on ${issue} (id ${buildCommentId(issue, version)}):\n${buildCommentBody(version)}`,
  );

export const commentReleasedIssues = async ({ args, env, fetch, git, log, logError }) => {
  const isDryRun = args.includes(DRY_RUN_FLAG);
  const [version, ...extra] = args.filter((arg) => arg !== DRY_RUN_FLAG);
  const key = env.LINEAR_API_KEY?.trim();
  const problem =
    (!VERSION_FORMAT.test(version ?? '') || extra.length > 0 ? USAGE : null) ??
    (!isDryRun && !key ? MISSING_KEY : null);
  if (problem) {
    logError(problem);
    return 1;
  }
  const { range, numbers } = listPullNumbers(git, version);
  const bodies = await Promise.all(numbers.map((number) => readPullBody(number, { env, fetch })));
  const issues = findIssueIds(bodies);
  log(`Range: ${range}`);
  log(`Pull requests: ${numbers.map((number) => `#${number}`).join(', ') || 'none'}`);
  log(`Issues: ${issues.join(', ') || 'none'}`);
  if (isDryRun) {
    describeDryRun(issues, version).forEach((line) => log(line));
    return 0;
  }
  const posted = await Promise.all(
    issues.map((issue) => postComment({ issue, version, key, fetch }, { log, logError })),
  );
  return posted.every(Boolean) ? 0 : 1;
};

if (import.meta.main) {
  process.exitCode = await commentReleasedIssues({
    args: process.argv.slice(2),
    env: process.env,
    fetch: globalThis.fetch,
    git: (args) => execFileSync('git', args, { encoding: 'utf8' }).trim(),
    log: (line) => console.log(line),
    logError: (line) => console.error(line),
  });
}
