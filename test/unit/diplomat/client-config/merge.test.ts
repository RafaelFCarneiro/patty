import { describe, expect, it } from 'vitest';
import { EnvKey } from '../../../../src/wire/out/client-config.js';
import { DEMO_ENV_ON, DEMO_ENV_VAR, DEMO_PORT, DEMO_SERVER_NAME } from '../../../../src/models/demo/core.js';
import {
  isPattyOwnEntry,
  mergeMcpServersKey,
  mergeServersKey,
  OPENCODE_ENTRY,
  resolveConfigObject,
  STDIO_ENTRY,
  VSCODE_ENTRY,
  withDemo,
  withoutServer,
  withProfile,
} from '../../../../src/diplomat/client-config/merge.js';

describe('mergeMcpServersKey', () => {
  it('adds patty entry to an empty config', () => {
    const result = mergeMcpServersKey({}, { ...STDIO_ENTRY });
    expect(result).toEqual({ mcpServers: { patty: STDIO_ENTRY } });
  });

  it('preserves existing mcpServers entries', () => {
    const existing = { mcpServers: { other: { command: 'other-cmd', args: [] } } };
    const result = mergeMcpServersKey(existing, { ...STDIO_ENTRY });
    expect(result.mcpServers).toEqual({
      other: { command: 'other-cmd', args: [] },
      patty: STDIO_ENTRY,
    });
  });

  it('overwrites an existing patty entry (idempotent)', () => {
    const existing = { mcpServers: { patty: { command: 'old', args: [] } } };
    const result = mergeMcpServersKey(existing, { ...STDIO_ENTRY });
    expect((result.mcpServers as Record<string, unknown>)['patty']).toEqual(STDIO_ENTRY);
  });

  it('preserves top-level keys unrelated to mcpServers', () => {
    const existing = { someAppPreference: true, mcpServers: {} };
    const result = mergeMcpServersKey(existing, { ...STDIO_ENTRY });
    expect(result['someAppPreference']).toBe(true);
  });

  it('treats a non-object mcpServers value as empty', () => {
    const existing = { mcpServers: 'corrupt' };
    const result = mergeMcpServersKey(existing, { ...STDIO_ENTRY });
    expect(result).toEqual({ mcpServers: { patty: STDIO_ENTRY } });
  });

  it('treats an array mcpServers value as empty', () => {
    const existing = { mcpServers: [] };
    const result = mergeMcpServersKey(existing, { ...STDIO_ENTRY });
    expect(result).toEqual({ mcpServers: { patty: STDIO_ENTRY } });
  });
});

describe('mergeServersKey', () => {
  it('adds patty entry under servers key (VS Code shape)', () => {
    const result = mergeServersKey({}, { ...VSCODE_ENTRY });
    expect(result).toEqual({ servers: { patty: VSCODE_ENTRY } });
  });

  it('preserves existing servers entries', () => {
    const existing = { servers: { other: { type: 'stdio', command: 'x', args: [] } } };
    const result = mergeServersKey(existing, { ...VSCODE_ENTRY });
    expect(result.servers).toEqual({
      other: { type: 'stdio', command: 'x', args: [] },
      patty: VSCODE_ENTRY,
    });
  });

  it('overwrites an existing patty entry (idempotent)', () => {
    const existing = { servers: { patty: { type: 'stdio', command: 'old', args: [] } } };
    const result = mergeServersKey(existing, { ...VSCODE_ENTRY });
    expect((result.servers as Record<string, unknown>)['patty']).toEqual(VSCODE_ENTRY);
  });

  it('preserves top-level keys unrelated to servers', () => {
    const existing = { inputs: [], servers: {} };
    const result = mergeServersKey(existing, { ...VSCODE_ENTRY });
    expect(result['inputs']).toEqual([]);
  });

  it('treats a non-object servers value as empty', () => {
    const existing = { servers: null };
    const result = mergeServersKey(existing, { ...VSCODE_ENTRY });
    expect(result).toEqual({ servers: { patty: VSCODE_ENTRY } });
  });

  it('treats an array servers value as empty', () => {
    const existing = { servers: [] };
    const result = mergeServersKey(existing, { ...VSCODE_ENTRY });
    expect(result).toEqual({ servers: { patty: VSCODE_ENTRY } });
  });
});

describe('resolveConfigObject', () => {
  it('returns plain objects', () => {
    const config = { mcpServers: {} };
    expect(resolveConfigObject(config)).toBe(config);
  });

  it.each([null, [], 'config'])('rejects non-object config roots: %j', (value) => {
    expect(resolveConfigObject(value)).toBeNull();
  });
});

describe('STDIO_ENTRY', () => {
  it('uses npx with the published package', () => {
    expect(STDIO_ENTRY.command).toBe('npx');
    expect(STDIO_ENTRY.args).toEqual(['-y', '@rfc0/patty@latest']);
  });
});

describe('VSCODE_ENTRY', () => {
  it('includes type:stdio required by VS Code', () => {
    expect(VSCODE_ENTRY.type).toBe('stdio');
    expect(VSCODE_ENTRY.command).toBe('npx');
  });
});

describe('withProfile (ADR-034 §5.2)', () => {
  it('leaves an ordinary install’s entry exactly as it always was', () => {
    expect(withProfile(STDIO_ENTRY, 'default', EnvKey.enum.env)).toBe(STDIO_ENTRY);
    expect(withProfile(VSCODE_ENTRY, 'default', EnvKey.enum.env)).toBe(VSCODE_ENTRY);
  });

  it('adds PATTY_PROFILE to the entry’s env only for a non-default profile, keeping the rest', () => {
    expect(withProfile(STDIO_ENTRY, 'work', EnvKey.enum.env)).toEqual({
      ...STDIO_ENTRY,
      env: { PATTY_PROFILE: 'work' },
    });
    expect(withProfile(VSCODE_ENTRY, 'work', EnvKey.enum.env)).toEqual({
      ...VSCODE_ENTRY,
      env: { PATTY_PROFILE: 'work' },
    });
  });
});

describe('the demo entry', () => {
  it('merges under its own name and leaves the patty entry alone', () => {
    const existing = { mcpServers: { patty: { command: 'real' } } };
    const demo = withDemo(STDIO_ENTRY, '/home/x/.patty/demo.db', EnvKey.enum.env);
    expect(mergeMcpServersKey(existing, demo, DEMO_SERVER_NAME).mcpServers).toEqual({
      patty: { command: 'real' },
      [DEMO_SERVER_NAME]: demo,
    });
    expect(mergeServersKey({}, demo, DEMO_SERVER_NAME)).toEqual({ servers: { [DEMO_SERVER_NAME]: demo } });
  });

  it('runs the same server against the demo database, port and key switch', () => {
    expect(withDemo(VSCODE_ENTRY, '/home/x/.patty/demo.db', EnvKey.enum.env)).toEqual({
      ...VSCODE_ENTRY,
      env: { DB_PATH: '/home/x/.patty/demo.db', PORT: String(DEMO_PORT), [DEMO_ENV_VAR]: DEMO_ENV_ON },
    });
  });
});

describe('withoutServer', () => {
  it('drops only the named server and keeps every other key', () => {
    const existing = { theme: 'dark', mcpServers: { a: { command: 'a' }, b: { command: 'b' } } };
    expect(withoutServer(existing, 'mcpServers', 'a')).toEqual({ theme: 'dark', mcpServers: { b: { command: 'b' } } });
    expect(existing.mcpServers).toHaveProperty('a');
  });

  it.each([
    ['no servers key', {}],
    ['a servers key that is not an object', { mcpServers: [] }],
    ['no such server', { mcpServers: { other: {} } }],
  ])('is null when there is nothing to remove (%s)', (_label, existing) => {
    expect(withoutServer(existing, 'mcpServers', 'a')).toBeNull();
  });
});

describe('the environment key', () => {
  it('is carried under the key a client names, and never added for the default profile', () => {
    expect(withProfile(OPENCODE_ENTRY, 'work', EnvKey.enum.environment)).toEqual({
      ...OPENCODE_ENTRY,
      environment: { PATTY_PROFILE: 'work' },
    });
    expect(withProfile(OPENCODE_ENTRY, 'default', EnvKey.enum.environment)).toBe(OPENCODE_ENTRY);
    expect(withDemo(OPENCODE_ENTRY, '/d.db', EnvKey.enum.environment)).toMatchObject({
      environment: { DB_PATH: '/d.db', PORT: String(DEMO_PORT), [DEMO_ENV_VAR]: DEMO_ENV_ON },
    });
  });
});

describe('isPattyOwnEntry', () => {
  it('is the entry setup writes, with no env or only the profile', () => {
    expect(isPattyOwnEntry(STDIO_ENTRY, STDIO_ENTRY, EnvKey.enum.env)).toBe(true);
    expect(isPattyOwnEntry({ ...STDIO_ENTRY, env: { PATTY_PROFILE: 'work' } }, STDIO_ENTRY, EnvKey.enum.env)).toBe(
      true,
    );
    expect(isPattyOwnEntry(VSCODE_ENTRY, VSCODE_ENTRY, EnvKey.enum.env)).toBe(true);
  });

  it.each([
    ['a token in env', { ...STDIO_ENTRY, env: { PATTY_TOKEN: 'ptk_x' } }, STDIO_ENTRY],
    ['more than the profile in env', { ...STDIO_ENTRY, env: { PATTY_PROFILE: 'work', PORT: '1' } }, STDIO_ENTRY],
    ['an env that is not an object', { ...STDIO_ENTRY, env: 'work' }, STDIO_ENTRY],
    ['a profile setup cannot write', { ...STDIO_ENTRY, env: { PATTY_PROFILE: '${input:profile}' } }, STDIO_ENTRY],
    ['a profile that is not a string', { ...STDIO_ENTRY, env: { PATTY_PROFILE: 1 } }, STDIO_ENTRY],
    ['a profile setup would trim', { ...STDIO_ENTRY, env: { PATTY_PROFILE: ' work' } }, STDIO_ENTRY],
    ['another version', { ...STDIO_ENTRY, args: ['-y', '@rfc0/patty@1.0.0'] }, STDIO_ENTRY],
    ['an HTTP entry', { type: 'http', url: 'http://127.0.0.1:3001/mcp' }, STDIO_ENTRY],
    ['the Claude shape where the VS Code one is expected', STDIO_ENTRY, VSCODE_ENTRY],
    ['a string', 'patty', STDIO_ENTRY],
    ['null', null, STDIO_ENTRY],
  ] as const)('is not an entry the person changed or wrote: %s', (_case, value, expected) => {
    expect(isPattyOwnEntry(value, expected, EnvKey.enum.env)).toBe(false);
  });
});
