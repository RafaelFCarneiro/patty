import type { Result } from 'neverthrow';
import { z } from 'zod';
import { reasonOf } from './error.js';

/** Why a client's configuration file could not be used (expected failures of `setup`). */
export const ClientConfigFailureCode = z.enum(['read_failed', 'write_failed']);
export type ClientConfigFailureCode = z.infer<typeof ClientConfigFailureCode>;

/** The name of PATTY's MCP server entry in every client's configuration. */
export const SERVER_NAME = 'patty';

export const SETUP_ERROR_PREFIX = 'patty setup:';

/** What every refusal of an unusable client file says first, and last. */
export const INVALID_ROOT_MESSAGE = 'does not contain a JSON object at the root';
export const LEFT_UNCHANGED = ' — left unchanged';

export type ClientConfigFailure = {
  code: ClientConfigFailureCode;
  path: string;
  /** The underlying system's own words (`EISDIR: …`). */
  reason: string;
  /** Raised before the failure and still owed to the person, ahead of it. */
  warnings: readonly string[];
};

export const clientConfigFailures = {
  readFailed: (path: string, cause: unknown): ClientConfigFailure => ({
    code: ClientConfigFailureCode.enum.read_failed,
    path,
    reason: reasonOf(cause),
    warnings: [],
  }),
  writeFailed: (path: string, cause: unknown, warnings: readonly string[] = []): ClientConfigFailure => ({
    code: ClientConfigFailureCode.enum.write_failed,
    path,
    reason: reasonOf(cause),
    warnings,
  }),
};

export type SkillPointer = { installDirectory: string; packagedSkill: string };

export const SKILL_POINTERS: readonly SkillPointer[] = [
  { installDirectory: 'patty-dashboard', packagedSkill: 'dashboard-building' },
  { installDirectory: 'patty-tour', packagedSkill: 'patty-tour' },
];

export const leftUnchangedNotOwn = (path: string): string => `  Left unchanged (not PATTY's own): ${path}`;

/** What a removal says of a named server entry, whichever entry it is. */
export const serverEntryLines = {
  removed: (name: string, path: string): string => `  Removed ${name} from ${path}`,
  absent: (name: string, path: string): string => `  No ${name} entry in ${path}`,
};

export const LeftoverKind = z.enum(['server_entry', 'skill_pointer']);
export type LeftoverKind = z.infer<typeof LeftoverKind>;

/** What a look finds: PATTY's own, or one of the same name that setup did not write. */
export const FindingState = z.enum(['own', 'not_own']);
export type FindingState = z.infer<typeof FindingState>;

/** What a removal did: only PATTY's own is ever removed. */
export const RemovalState = z.enum(['removed', 'not_own', 'absent']);
export type RemovalState = z.infer<typeof RemovalState>;

/** `removeCommand`: the client's own command that takes out an entry setup did not write. */
export type Leftover<State extends FindingState | RemovalState> = {
  kind: LeftoverKind;
  path: string;
  state: State;
  removeCommand?: string;
};
export type LeftoverFinding = Leftover<FindingState>;

export const leftover = <State extends FindingState | RemovalState>(
  kind: LeftoverKind,
  path: string,
  state: State,
  removeCommand?: string,
): Leftover<State> => ({ kind, path, state, ...(removeCommand && { removeCommand }) });
export type LeftoverRemoval = Leftover<RemovalState>;

/** A removal that stopped part-way: `done` is what it had already taken out, still owed to the person. */
export type RemovalFailure = ClientConfigFailure & { done: readonly LeftoverRemoval[] };

export type RemovalResult = Result<readonly LeftoverRemoval[], RemovalFailure>;

/** How a client installs a plugin: its CLI's commands in a terminal; its CLI adds the marketplace and the client's
 *  own menu installs; or a link the client opens. */
export const PluginInstallKind = z.enum(['commands', 'in_client', 'link']);
export type PluginInstallKind = z.infer<typeof PluginInstallKind>;

export type PluginInstall =
  | { kind: typeof PluginInstallKind.enum.commands; cli: string }
  | { kind: typeof PluginInstallKind.enum.in_client; cli: string; app: string; menu: readonly string[] }
  | { kind: typeof PluginInstallKind.enum.link };

/** What a plugin client's `--config` does: write the client's config file, or print the entry to paste. */
export const ConfigRoute = z.enum(['written', 'printed']);
export type ConfigRoute = z.infer<typeof ConfigRoute>;

/** Where Claude Code's own `claude mcp add` keeps a server: for every project, or for the current one. */
export const ClaudeScope = z.enum(['user', 'local']);
export type ClaudeScope = z.infer<typeof ClaudeScope>;

export const SKILL_POINTER_MARKER = '<!-- patty:skill-pointer -->';

export type SkillOutcome = Result<string, ClientConfigFailure>;

export type ClientLookup<Client> = { client: Client; exit?: undefined } | { client?: undefined; exit: number };
