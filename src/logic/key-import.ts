import { EncryptionKey } from '../models/encryption-key.js';
import {
  KEY_FILE_LINE_ENDINGS,
  KEY_FILE_MAX_CHARACTERS,
  KeyImportRefusal,
  type KeySources,
} from '../models/key-import.js';

export const decodeKeyFile = (contents: string): string | null => {
  if (contents.length > KEY_FILE_MAX_CHARACTERS) return null;
  const ending = KEY_FILE_LINE_ENDINGS.find((candidate) => contents.endsWith(candidate));
  const parsed = EncryptionKey.safeParse(ending === undefined ? contents : contents.slice(0, -ending.length));
  return parsed.success ? parsed.data : null;
};

const REFUSALS = [
  [KeyImportRefusal.enum.key_file_configured, (sources) => sources.keyFileConfigured],
  [KeyImportRefusal.enum.key_env_configured, (sources) => sources.keyEnvConfigured],
  [KeyImportRefusal.enum.keychain_holds_key, (sources) => sources.keychainHoldsKey],
] as const satisfies readonly (readonly [KeyImportRefusal, (sources: KeySources) => boolean])[];

/** Permission bits for group and others: a key file must carry none of them. */
const GROUP_AND_OTHER_BITS = 0o077;

export const isOwnerOnlyMode = (mode: number): boolean => (mode & GROUP_AND_OTHER_BITS) === 0;

export const keyImportRefusal = (sources: KeySources): KeyImportRefusal | null =>
  REFUSALS.find(([, applies]) => applies(sources))?.[0] ?? null;
