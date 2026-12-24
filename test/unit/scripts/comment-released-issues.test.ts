import { spawnSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import {
  buildCommentId,
  commentReleasedIssues,
  findIssueIds,
  parsePullNumber,
} from '../../../scripts/comment-released-issues.mjs';

const KEY = 'lin_api_test_key';
const VERSION = '2.2.0';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const POSTED = { data: { commentCreate: { success: true } } };

const json = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status });

type Reply = () => Response;

type Init = { method?: string; headers: Record<string, string>; body?: string };

const PULLS_URL = 'https://api.github.com/repos/RafaelFCarneiro/patty/pulls';
const TITLES = 'feat: PATTY-99 thing (#7)\nchore: no number\nfix: another (#9)';

const runScript = async (options: { args?: string[]; env?: object; pulls?: Reply[]; replies?: Reply[] } = {}) => {
  const { args = [VERSION], env = { LINEAR_API_KEY: KEY }, replies = [] } = options;
  const { pulls = [() => json({ body: 'Fixes PATTY-1\nPart of PATTY-2' }), () => json({ body: 'Fixes PATTY-3' })] } =
    options;
  const reads: { url: string; headers: Record<string, string> }[] = [];
  const posts: { headers: Record<string, string>; input: Record<string, unknown> }[] = [];
  const output: string[] = [];
  const fetch = vi.fn(async (url: string, init: Init) => {
    if (init.method !== 'POST') {
      reads.push({ url, headers: init.headers });
      return pulls[url === `${PULLS_URL}/7` ? 0 : 1]!();
    }
    posts.push({ headers: init.headers, input: JSON.parse(init.body!).variables.input });
    return (replies[posts.length - 1] ?? (() => json(POSTED)))();
  });
  const git = vi.fn((gitArgs: string[]) => (gitArgs[0] === 'describe' ? 'patty-v2.1.0' : TITLES));
  const log = (line: string) => void output.push(line);
  const code = await commentReleasedIssues({ args, env, fetch, git, log, logError: log });
  return { code, reads, posts, output: output.join('\n'), fetch, git };
};

describe('findIssueIds', () => {
  it('reads every id on Fixes and Part of lines, CRLF included', () => {
    expect(findIssueIds(['Fixes PATTY-1, PATTY-2\r\nPart of PATTY-3'])).toEqual(['PATTY-1', 'PATTY-2', 'PATTY-3']);
  });

  it('ignores an id anywhere else in the body', () => {
    const body = 'PATTY-1\nSee PATTY-2\n  Fixes PATTY-3\nThis Fixes PATTY-4\nFixesPATTY-5\nFixes EFR-6';
    expect(findIssueIds([body])).toEqual([]);
  });

  it('keeps each id once across lines and PRs', () => {
    expect(findIssueIds(['Fixes PATTY-1\nPart of PATTY-1', 'Part of PATTY-1'])).toEqual(['PATTY-1']);
  });

  it('gives none for a body without those lines', () => {
    expect(findIssueIds(['Just a description.', ''])).toEqual([]);
  });
});

describe('parsePullNumber', () => {
  it('takes the number that ends the title', () => {
    expect(parsePullNumber('fix: revert "x (#1)" (#22)')).toBe('22');
  });

  it('ignores a number elsewhere in the title', () => {
    expect(parsePullNumber('fix: follow-up to (#1) and #2')).toBeNull();
  });
});

describe('buildCommentId', () => {
  it('is a stable UUID v4 per issue and version', () => {
    const id = buildCommentId('PATTY-20', VERSION);
    expect(id).toMatch(UUID_V4);
    expect(id).toBe('c109fd5a-5eb2-4c3f-a37c-3e9e30e1ac06');
    expect(buildCommentId('PATTY-20', '2.2.1')).not.toBe(id);
    expect(buildCommentId('PATTY-21', VERSION)).not.toBe(id);
  });
});

describe('commentReleasedIssues', () => {
  it('reads the range up to the release tag and posts one comment per issue', async () => {
    const { code, posts, git } = await runScript();
    expect(code).toBe(0);
    expect(git).toHaveBeenCalledWith(['describe', '--tags', '--abbrev=0', '--match=patty-v*', 'patty-v2.2.0^']);
    expect(git).toHaveBeenCalledWith(['log', '--format=%s', 'patty-v2.1.0..patty-v2.2.0']);
    expect(posts.map((post) => post.input.issueId)).toEqual(['PATTY-1', 'PATTY-2', 'PATTY-3']);
    expect(posts[0]?.headers.authorization).toBe(KEY);
    expect(posts[0]?.input).toEqual({
      id: buildCommentId('PATTY-1', VERSION),
      issueId: 'PATTY-1',
      doNotSubscribeToIssue: true,
      body:
        'Released in 2.2.0\n\n' +
        '[GitHub release](https://github.com/RafaelFCarneiro/patty/releases/tag/patty-v2.2.0) · ' +
        '[npm](https://www.npmjs.com/package/@rfc0/patty/v/2.2.0)',
    });
  });

  it('reads the body of each PR in the range, with the GitHub token when there is one', async () => {
    const anonymous = await runScript();
    expect(anonymous.reads.map((read) => read.url)).toEqual([`${PULLS_URL}/7`, `${PULLS_URL}/9`]);
    expect(anonymous.reads[0]?.headers).not.toHaveProperty('authorization');
    const signed = await runScript({ env: { LINEAR_API_KEY: KEY, GITHUB_TOKEN: 't' } });
    expect(signed.reads[0]?.headers.authorization).toBe('Bearer t');
  });

  it('fails, posting nothing, when a PR cannot be read', async () => {
    const forbidden = () => json({ message: 'rate limited' }, 403);
    await expect(runScript({ pulls: [forbidden, forbidden] })).rejects.toThrow(/Reading PR #\d failed: HTTP 403/);
  });

  it('takes a PR without a description as naming no issue', async () => {
    const { code, posts } = await runScript({
      pulls: [() => json({ body: null }), () => json({ body: 'Fixes PATTY-3' })],
    });
    expect(code).toBe(0);
    expect(posts.map((post) => post.input.issueId)).toEqual(['PATTY-3']);
  });

  it('exits 1 when only the last comment fails', async () => {
    const posted = () => json(POSTED);
    const { code } = await runScript({ replies: [posted, posted, () => json({}, 500)] });
    expect(code).toBe(1);
  });

  it.each([
    ['an HTTP error', () => json(POSTED, 500), 'HTTP 500'],
    ['GraphQL errors', () => json({ ...POSTED, errors: [{ message: `no ${KEY}` }] }), 'no ***'],
    ['success false', () => json({ data: { commentCreate: { success: false } } }), 'did not succeed'],
    ['an unreadable answer', () => new Response('<html>'), 'did not succeed'],
    [
      'a network error',
      () => {
        throw new Error(`bad header ${KEY}`);
      },
      'bad header ***',
    ],
  ])('exits 1 after %s, having posted the others', async (_name, failure, message) => {
    const { code, posts, output } = await runScript({ replies: [failure] });
    expect(code).toBe(1);
    expect(posts).toHaveLength(3);
    expect(output).toContain('PATTY-1: ');
    expect(output).toContain(message);
    expect(output).toContain('Commented on PATTY-3');
    expect(output).not.toContain(KEY);
  });

  it.each([[{}], [{ LINEAR_API_KEY: '  \n' }]])('fails without a key, before reading anything (%j)', async (env) => {
    const { code, fetch, output } = await runScript({ env });
    expect(code).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
    expect(output).toContain('LINEAR_API_KEY is not set');
  });

  it.each([[[VERSION, '--dry-run']], [['--dry-run', VERSION]]])('posts nothing on a dry run (%j)', async (args) => {
    const { code, posts, output } = await runScript({ args });
    expect(code).toBe(0);
    expect(posts).toEqual([]);
    expect(output).toContain('Would comment on PATTY-1');
    expect(output).not.toContain(KEY);
  });

  it.each([[[]], [['v2.2.0']], [[VERSION, '--dryrun']]])('rejects the arguments %j', async (args) => {
    const { code, fetch } = await runScript({ args });
    expect(code).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('runs a dry run without a key', async () => {
    const { code, posts } = await runScript({ args: [VERSION, '--dry-run'], env: {} });
    expect(code).toBe(0);
    expect(posts).toEqual([]);
  });

  it('posts nothing when no PR names an issue', async () => {
    const { code, posts, output } = await runScript({
      pulls: [() => json({ body: 'No issue here.' }), () => json({ body: '' })],
    });
    expect(code).toBe(0);
    expect(posts).toEqual([]);
    expect(output).toContain('Issues: none');
  });
});

describe('the command', () => {
  it('exits 1 with the usage on bad arguments', () => {
    const run = spawnSync(process.execPath, ['scripts/comment-released-issues.mjs', 'bogus'], { encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('Usage: comment-released-issues.mjs');
  });
});
