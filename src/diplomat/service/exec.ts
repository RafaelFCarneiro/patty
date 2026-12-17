import { execFile } from 'node:child_process';
import { err, ok, type Result } from 'neverthrow';
import { reasonOf } from '../../models/error.js';

/** Runs an OS command without a shell and answers its stdout, or why it failed. */
export type Exec = (command: string, args: readonly string[]) => Promise<Result<string, string>>;

export const execCommand: Exec = (command, args) =>
  new Promise((resolve) => {
    execFile(command, [...args], { windowsHide: true }, (error, stdout, stderr) =>
      resolve(error === null ? ok(stdout) : err(`${command} ${args.join(' ')}: ${stderr.trim() || reasonOf(error)}`)),
    );
  });

/** The command's outcome without its output, for the steps that only need to have worked. */
export const succeeded = async (run: Promise<Result<string, string>>): Promise<Result<void, string>> =>
  (await run).map(() => undefined);
