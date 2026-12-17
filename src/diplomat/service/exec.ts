import { execFile } from 'node:child_process';
import { err, ok, type Result } from 'neverthrow';
import { reasonOf } from '../../models/error.js';

/** Runs an OS command without a shell and answers its stdout, or why it failed. */
export type Exec = (command: string, args: readonly string[]) => Promise<Result<string, string>>;

/** No limit: a command runs until it ends. */
const NO_TIMEOUT = 0;

/** `execCommand`, killed and failed once it runs longer than `timeoutMs`. */
export const execCommandWithin =
  (timeoutMs: number): Exec =>
  (command, args) =>
    new Promise((resolve) => {
      execFile(command, [...args], { windowsHide: true, timeout: timeoutMs }, (error, stdout, stderr) =>
        resolve(error === null ? ok(stdout) : err(`${command} ${args.join(' ')}: ${stderr.trim() || reasonOf(error)}`)),
      );
    });

export const execCommand: Exec = execCommandWithin(NO_TIMEOUT);

/** The command's outcome without its output, for the steps that only need to have worked. */
export const succeeded = async (run: Promise<Result<string, string>>): Promise<Result<void, string>> =>
  (await run).map(() => undefined);
