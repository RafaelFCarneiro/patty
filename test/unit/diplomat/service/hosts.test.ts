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

const QUICK_STOP = { waitMs: 1000, pollMs: 1 };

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
    const { exec, lines } = fakeExec({ 'launchctl print': ok('\tstate = not running\n') });
    const host = launchdHost(501, exec, QUICK_STOP);
    await host.start();
    expect((await host.stop()).isOk()).toBe(true);
    expect(lines).toEqual([
      'launchctl kickstart gui/501/dev.rfc0.patty',
      'launchctl kill SIGTERM gui/501/dev.rfc0.patty',
      'launchctl print gui/501/dev.rfc0.patty',
    ]);
  });

  it('stops only once the process has exited, so nothing migrates under it', async () => {
    const answers = ['\tstate = running\n', '\tstate = running\n', '\tstate = not running\n'];
    const prints: string[] = [];
    const exec: Exec = async (_command, args) => {
      if (args[0] !== 'print') return ok('');
      prints.push('print');
      return ok(answers.shift() ?? '');
    };
    expect((await launchdHost(501, exec, QUICK_STOP).stop()).isOk()).toBe(true);
    expect(prints).toHaveLength(3);
  });

  it('fails a stop the process outlives', async () => {
    const { exec } = fakeExec({ 'launchctl print': ok('\tstate = running\n') });
    const stopped = await launchdHost(501, exec, { waitMs: 20, pollMs: 5 }).stop();
    expect(stopped._unsafeUnwrapErr()).toContain('still running');
  });

  it('reads running from launchctl print, and not running when it fails', async () => {
    const running = fakeExec({ 'launchctl print': ok('\tstate = running\n') });
    expect(await launchdHost(501, running.exec).status()).toEqual({ running: true });
    const missing = fakeExec({ 'launchctl print': err('not found') });
    expect(await launchdHost(501, missing.exec).status()).toEqual({ running: false });
  });

  it('removes an agent that was not loaded, deleting its file', async () => {
    const { exec } = fakeExec({ 'launchctl bootout': err('not loaded') });
    const unit = unitAt('dev.rfc0.patty.plist');
    const host = launchdHost(501, exec);
    await host.install(unit);
    expect((await host.remove(unit.path)).isOk()).toBe(true);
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
    expect((await systemdHost(exec).remove(unit.path)).isOk()).toBe(true);
    expect(existsSync(unit.path)).toBe(false);
    expect(lines).toEqual(['systemctl --user disable --now patty.service', 'systemctl --user daemon-reload']);
  });

  it('finishes a removal whose unit file is already gone, which systemd could no longer disable', async () => {
    const { exec, lines } = fakeExec({ 'systemctl --user disable': err('Unit patty.service does not exist') });
    expect((await systemdHost(exec).remove(unitAt('patty.service').path)).isOk()).toBe(true);
    expect(lines).toEqual(['systemctl --user daemon-reload']);
  });

  it('still fails a removal whose unit file is there but systemd will not disable', async () => {
    const { exec } = fakeExec({ 'systemctl --user disable': err('access denied') });
    const unit = unitAt('patty.service');
    await systemdHost(exec).install(unit);
    expect((await systemdHost(exec).remove(unit.path))._unsafeUnwrapErr()).toBe('access denied');
    expect(existsSync(unit.path)).toBe(true);
  });

  it('reads active', async () => {
    const { exec } = fakeExec({ 'systemctl --user is-active': ok('active\n') });
    expect(await systemdHost(exec).status()).toEqual({ running: true });
    const stopped = fakeExec({ 'systemctl --user is-active': err('inactive') });
    expect(await systemdHost(stopped.exec).status()).toEqual({ running: false });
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

  it('runs, ends (waiting until it is no longer running) and deletes the task by name', async () => {
    const { exec, lines } = fakeExec({ 'schtasks /Query': ok('"\\PATTY","N/A","Ready"\r\n') });
    const host = taskHost(exec, QUICK_STOP);
    await host.start();
    expect((await host.stop()).isOk()).toBe(true);
    await host.remove(unitAt('PATTY.xml').path);
    expect(lines).toEqual([
      'schtasks /Run /TN PATTY',
      'schtasks /End /TN PATTY',
      'schtasks /Query /TN PATTY /FO CSV /NH',
      'schtasks /Delete /TN PATTY /F',
    ]);
  });

  it('reads Running from the query row', async () => {
    const { exec } = fakeExec({ 'schtasks /Query': ok('"\\PATTY","N/A","Running"\r\n') });
    expect(await taskHost(exec).status()).toEqual({ running: true });
    const ready = fakeExec({ 'schtasks /Query': ok('"\\PATTY","N/A","Ready"\r\n') });
    expect(await taskHost(ready.exec).status()).toEqual({ running: false });
  });
});
