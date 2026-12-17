import { mkdtempSync, readFileSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { err, ok, type Result } from 'neverthrow';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Exec } from '../../../../src/diplomat/service/exec.js';
import { launchdHost } from '../../../../src/diplomat/service/launchd.js';
import { systemdHost } from '../../../../src/diplomat/service/systemd.js';
import { taskHost } from '../../../../src/diplomat/service/task.js';
import { UTF16_BOM } from '../../../../src/diplomat/service/unit-file.js';

/** Records each command; `answers` gives the output (or failure) of a command whose line starts with its key. */
const fakeExec = (answers: Record<string, Result<string, string>> = {}) => {
  const lines: string[] = [];
  const exec: Exec = async (command, args) => {
    const line = [command, ...args].join(' ');
    lines.push(line);
    const answer = Object.entries(answers).find(([prefix]) => line.startsWith(prefix));
    return answer?.[1] ?? ok('');
  };
  return { exec, lines };
};

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'patty-service-host-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const unitAt = (name: string) => ({ path: join(dir, 'units', name), contents: 'unit contents' });

describe('launchdHost', () => {
  it('writes the agent owner-only, boots out any loaded one, then bootstraps it into the GUI session', async () => {
    const { exec, lines } = fakeExec({ 'launchctl bootout': err('not loaded') });
    const unit = unitAt('dev.rfc0.patty.plist');
    expect((await launchdHost(501, exec).install(unit)).isOk()).toBe(true);
    expect(readFileSync(unit.path, 'utf8')).toBe('unit contents');
    expect(statSync(unit.path).mode & 0o777).toBe(0o600);
    expect(lines).toEqual(['launchctl bootout gui/501/dev.rfc0.patty', `launchctl bootstrap gui/501 ${unit.path}`]);
  });

  it('starts with kickstart and stops with SIGTERM, a clean exit KeepAlive does not restart', async () => {
    const { exec, lines } = fakeExec();
    const host = launchdHost(501, exec);
    await host.start();
    await host.stop();
    expect(lines).toEqual([
      'launchctl kickstart gui/501/dev.rfc0.patty',
      'launchctl kill SIGTERM gui/501/dev.rfc0.patty',
    ]);
  });

  it('reads running from launchctl print, and nothing registered when it fails', async () => {
    const running = fakeExec({ 'launchctl print': ok('\tstate = running\n') });
    expect(await launchdHost(501, running.exec).status()).toEqual({ registered: true, running: true });
    const missing = fakeExec({ 'launchctl print': err('not found') });
    expect(await launchdHost(501, missing.exec).status()).toEqual({ registered: false, running: false });
  });

  it('removes an agent that was not loaded, deleting its file', async () => {
    const { exec } = fakeExec({ 'launchctl bootout': err('not loaded') });
    const unit = unitAt('dev.rfc0.patty.plist');
    const host = launchdHost(501, exec);
    await host.install(unit);
    expect((await host.remove(unit)).isOk()).toBe(true);
    expect(existsSync(unit.path)).toBe(false);
  });
});

describe('systemdHost', () => {
  it('writes the user unit, reloads and enables it', async () => {
    const { exec, lines } = fakeExec();
    expect((await systemdHost(exec).install(unitAt('patty.service'))).isOk()).toBe(true);
    expect(lines).toEqual(['systemctl --user daemon-reload', 'systemctl --user enable patty.service']);
  });

  it('carries the reason a step failed', async () => {
    const { exec } = fakeExec({ 'systemctl --user start': err('unit failed') });
    expect((await systemdHost(exec).start())._unsafeUnwrapErr()).toBe('unit failed');
  });

  it('disables and stops on remove, deletes the unit and reloads', async () => {
    const { exec, lines } = fakeExec();
    const unit = unitAt('patty.service');
    await systemdHost(exec).install(unit);
    lines.splice(0);
    expect((await systemdHost(exec).remove(unit)).isOk()).toBe(true);
    expect(existsSync(unit.path)).toBe(false);
    expect(lines).toEqual(['systemctl --user disable --now patty.service', 'systemctl --user daemon-reload']);
  });

  it('reads enabled and active', async () => {
    const { exec } = fakeExec({ 'systemctl --user is-active': ok('active\n') });
    expect(await systemdHost(exec).status()).toEqual({ registered: true, running: true });
    const stopped = fakeExec({
      'systemctl --user is-active': err('inactive'),
      'systemctl --user is-enabled': err('no'),
    });
    expect(await systemdHost(stopped.exec).status()).toEqual({ registered: false, running: false });
  });

  it('enables lingering for this user only when asked', async () => {
    const { exec, lines } = fakeExec();
    await systemdHost(exec).enableLinger();
    expect(lines).toEqual(['loginctl enable-linger']);
  });
});

describe('taskHost', () => {
  it('writes the task XML as UTF-16 with its mark and registers it, replacing one in place', async () => {
    const { exec, lines } = fakeExec();
    const unit = unitAt('PATTY.xml');
    expect((await taskHost(exec).install(unit)).isOk()).toBe(true);
    expect(readFileSync(unit.path, 'utf16le')).toBe(`${UTF16_BOM}unit contents`);
    expect(lines).toEqual([`schtasks /Create /TN PATTY /XML ${unit.path} /F`]);
  });

  it('runs, ends and deletes the task by name', async () => {
    const { exec, lines } = fakeExec();
    const host = taskHost(exec);
    await host.start();
    await host.stop();
    await host.remove(unitAt('PATTY.xml'));
    expect(lines).toEqual(['schtasks /Run /TN PATTY', 'schtasks /End /TN PATTY', 'schtasks /Delete /TN PATTY /F']);
  });

  it('reads Running from the query row', async () => {
    const { exec } = fakeExec({ 'schtasks /Query': ok('"\\PATTY","N/A","Running"\r\n') });
    expect(await taskHost(exec).status()).toEqual({ registered: true, running: true });
    const ready = fakeExec({ 'schtasks /Query': ok('"\\PATTY","N/A","Ready"\r\n') });
    expect(await taskHost(ready.exec).status()).toEqual({ registered: true, running: false });
  });
});
