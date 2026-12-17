import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { ResultAsync, type Result } from 'neverthrow';
import { reasonOf } from '../../models/error.js';
import type { ServiceUnitFile } from '../../models/service.js';

/** The unit file is the person's own (their LaunchAgents or systemd user folder): readable by them only. */
const UNIT_FILE_MODE = 0o600;

/** UTF-16 with its byte-order mark is the encoding the Scheduled Task XML declares. */
export const UTF16_BOM = '\ufeff';

export const writeUnitFile = async (
  unit: ServiceUnitFile,
  encoding: BufferEncoding = 'utf8',
): Promise<Result<void, string>> =>
  ResultAsync.fromPromise(
    mkdir(dirname(unit.path), { recursive: true }).then(() =>
      writeFile(unit.path, unit.contents, { encoding, mode: UNIT_FILE_MODE }),
    ),
    reasonOf,
  );

export const removeUnitFile = async (unit: ServiceUnitFile): Promise<Result<void, string>> =>
  ResultAsync.fromPromise(rm(unit.path, { force: true }), reasonOf);
