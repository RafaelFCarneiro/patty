import { existsSync, rmdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ok, Result } from 'neverthrow';
import * as R from 'remeda';
import type { ClientSetupReport, ClientSetupResult } from '../../controllers/deps.js';
import {
  clientConfigFailures,
  leftUnchangedNotOwn,
  FindingState,
  leftover,
  LeftoverKind,
  RemovalState,
  type Leftover,
  type LeftoverFinding,
  type LeftoverRemoval,
  type RemovalResult,
  SKILL_POINTER_MARKER,
  SKILL_POINTERS,
  type ClientConfigFailure,
  type SkillOutcome,
  type SkillPointer,
} from '../../models/client-config.js';
import { readText, writeText } from './fs.js';

/** The packaged skills, resolved from this module (not the working directory), 3 levels below the package root. */
export const SKILLS_ROOT = fileURLToPath(new URL('../../../skills', import.meta.url));

const SKILL_FILE = 'SKILL.md';

const fileOf = (root: string, { installDirectory }: SkillPointer): string => join(root, installDirectory, SKILL_FILE);

const isPattyOwn = (content: string): boolean => content.split(/\r?\n/).includes(SKILL_POINTER_MARKER);

const installOne = (root: string, pointer: SkillPointer): SkillOutcome => {
  const target = fileOf(root, pointer);
  const existing: Result<string | null, unknown> = existsSync(target) ? readText(target) : ok(null);
  return existing
    .mapErr((cause) => clientConfigFailures.readFailed(target, cause))
    .andThen((current): SkillOutcome => {
      if (current !== null && !isPattyOwn(current)) return ok(leftUnchangedNotOwn(target));
      return readText(join(SKILLS_ROOT, pointer.packagedSkill, SKILL_FILE))
        .mapErr((cause) => clientConfigFailures.readFailed(join(SKILLS_ROOT, pointer.packagedSkill, SKILL_FILE), cause))
        .andThen((pointerText) =>
          writeText(target, pointerText).mapErr((cause) => clientConfigFailures.writeFailed(target, cause)),
        )
        .map(() => `  Installed skill: ${target}`);
    });
};

const removeFile = Result.fromThrowable((target: string, directory: string) => {
  rmSync(target);
  try {
    rmdirSync(directory);
  } catch {
    // The folder holds something else of the person's: it stays.
  }
}, R.identity());

const skillPointer = <State extends FindingState | RemovalState>(path: string, state: State): Leftover<State> =>
  leftover(LeftoverKind.enum.skill_pointer, path, state);

const removeOne = (root: string, pointer: SkillPointer): Result<LeftoverRemoval, ClientConfigFailure> => {
  const target = fileOf(root, pointer);
  if (!existsSync(target)) return ok(skillPointer(target, RemovalState.enum.absent));
  return readText(target)
    .mapErr((cause) => clientConfigFailures.readFailed(target, cause))
    .andThen((current) => {
      if (!isPattyOwn(current)) return ok(skillPointer(target, RemovalState.enum.not_own));
      return removeFile(target, join(root, pointer.installDirectory))
        .mapErr((cause) => clientConfigFailures.writeFailed(target, cause))
        .map(() => skillPointer(target, RemovalState.enum.removed));
    });
};

/** A pointer that cannot be read is not reported: only a readable file can be told to be PATTY's own. */
const isOwnPointerAt = (target: string): boolean =>
  existsSync(target) && readText(target).map(isPattyOwn).unwrapOr(false);

export const installSkills = (root: string): ClientSetupResult =>
  Result.combine(SKILL_POINTERS.map((pointer) => installOne(root, pointer))).map((lines): ClientSetupReport => ({
    warnings: [],
    lines,
  }));

export const removeSkills = (root: string): RemovalResult => {
  const results = SKILL_POINTERS.map((pointer) => removeOne(root, pointer));
  const done = results.flatMap((result) => (result.isOk() ? [result.value] : []));
  return Result.combine(results)
    .map(() => done)
    .mapErr((failure) => ({ ...failure, done }));
};

/** PATTY's own pointers still installed; a file of the person's own is theirs, so it is not reported. */
export const findOwnSkills = (root: string): readonly LeftoverFinding[] =>
  SKILL_POINTERS.map((pointer) => fileOf(root, pointer))
    .filter(isOwnPointerAt)
    .map((path) => skillPointer(path, FindingState.enum.own));
