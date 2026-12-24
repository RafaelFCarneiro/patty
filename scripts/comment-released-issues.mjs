#!/usr/bin/env node
// Node built-ins and import-free modules only: the release job runs this without installing dependencies.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { PACKAGE_NAME, REPOSITORY_URL } from '../src/models/package.ts';

const REPOSITORY_SLUG = new URL(REPOSITORY_URL).pathname.slice(1);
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

// Linear accepts only a UUID v4 as a comment id.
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
  `[GitHub release](${REPOSITORY_URL}/releases/tag/${TAG_PREFIX}${version}) · ` +
  `[npm](https://www.npmjs.com/package/${PACKAGE_NAME}/v/${version})`;

const readReleaseRange = (git, version) => {
  const tag = `${TAG_PREFIX}${version}`;
  const previousTag = git(['describe', '--tags', '--abbrev=0', `--match=${TAG_PREFIX}*`, `${tag}^`]);
  const titles = git(['log', '--format=%s', `${previousTag}..${tag}`]).split('\n');
  return { range: `${previousTag}..${tag}`, numbers: titles.map(parsePullNumber).filter(Boolean) };
};

const readPullBody = async (number, { env, fetch }) => {
  const authorization = env.GITHUB_TOKEN ? { authorization: `Bearer ${env.GITHUB_TOKEN}` } : {};
  const response = await fetch(`https://api.github.com/repos/${REPOSITORY_SLUG}/pulls/${number}`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'patty-release-comment', ...authorization },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Reading PR #${number} failed: HTTP ${response.status}`);
  return (await response.json()).body ?? '';
};

const isPosted = (response, payload) =>
  response.ok && !payload?.errors && payload?.data?.commentCreate?.success === true;

const describeFailure = (response, payload) => {
  const messages = payload?.errors?.map((error) => error.message).join('; ');
  return `HTTP ${response.status}: ${messages || 'commentCreate did not succeed'}`;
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
  if (!isPosted(response, payload)) throw new Error(describeFailure(response, payload));
};

const tryPostComment = async (target, { log, logError }) => {
  try {
    await sendComment(target);
    log(`Commented on ${target.issue}`);
    return true;
  } catch (error) {
    logError(`${target.issue}: ${String(error.message).replaceAll(target.key, '***')}`);
    return false;
  }
};

const describeDryRun = (issue, version) =>
  `Would comment on ${issue} (id ${buildCommentId(issue, version)}):\n${buildCommentBody(version)}`;

const parseArguments = (args, env) => {
  const isDryRun = args.includes(DRY_RUN_FLAG);
  const [version, ...extra] = args.filter((arg) => arg !== DRY_RUN_FLAG);
  const key = env.LINEAR_API_KEY?.trim();
  if (!VERSION_FORMAT.test(version ?? '') || extra.length > 0) return { problem: USAGE };
  if (!isDryRun && !key) return { problem: MISSING_KEY };
  return { version, isDryRun, key };
};

const formatList = (items) => items.join(', ') || 'none';

const findReleasedIssues = async (version, { env, fetch, git, log }) => {
  const { range, numbers } = readReleaseRange(git, version);
  const issues = findIssueIds(await Promise.all(numbers.map((number) => readPullBody(number, { env, fetch }))));
  log(`Range: ${range}`);
  log(`Pull requests: ${formatList(numbers.map((number) => `#${number}`))}`);
  log(`Issues: ${formatList(issues)}`);
  return issues;
};

export const commentReleasedIssues = async ({ args, env, fetch, git, log, logError }) => {
  const { problem, version, isDryRun, key } = parseArguments(args, env);
  if (problem) {
    logError(problem);
    return 1;
  }
  const issues = await findReleasedIssues(version, { env, fetch, git, log });
  if (isDryRun) {
    issues.forEach((issue) => log(describeDryRun(issue, version)));
    return 0;
  }
  const posted = await Promise.all(
    issues.map((issue) => tryPostComment({ issue, version, key, fetch }, { log, logError })),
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
