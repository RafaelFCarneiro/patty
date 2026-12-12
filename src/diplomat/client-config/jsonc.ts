import {
  applyEdits,
  createScanner,
  findNodeAtLocation,
  modify,
  parse,
  parseTree,
  ParseErrorCode,
  SyntaxKind,
  type Edit,
  type Node,
  type ParseError,
} from 'jsonc-parser';
import { INVALID_ROOT_MESSAGE, LEFT_UNCHANGED } from '../../models/client-config.js';
import { McpLayout } from '../../wire/out/client-config.js';
import { resolveConfigObject } from './merge.js';

// ---------------------------------------------------------------------------
// Pure JSONC editing of OpenCode's configuration (testable without FS)
// ---------------------------------------------------------------------------

/** The V2 layout keeps servers at `mcp.servers.<name>`. */
const MCP_KEY = 'mcp';
const SERVERS_KEY = 'servers';
const SERVERS_PATH = [MCP_KEY, SERVERS_KEY] as const;

const BYTE_ORDER_MARK = '\uFEFF';

const EMPTY_DOCUMENT = '{}';

const CRLF = '\r\n';
const LF = '\n';

/** The document's own line ending: CRLF when it holds one, else LF. */
const lineEnding = (text: string): string => (text.includes(CRLF) ? CRLF : LF);

export const OPENCODE_V1_LAYOUT_MESSAGE =
  'is in OpenCode\'s V1 layout (servers directly under "mcp") — migrate it first (see "Migrate from V1" at ' +
  `https://opencode.ai/docs/mcp-servers), then run setup again${LEFT_UNCHANGED}`;

export const UNUSABLE_JSONC_MESSAGE = `${INVALID_ROOT_MESSAGE}, or is not valid JSON/JSONC${LEFT_UNCHANGED}`;

export const DUPLICATE_KEY_MESSAGE = `repeats a key on the way to the entry, so it cannot be edited safely${LEFT_UNCHANGED}`;

const OPENCODE_SERVERS_NOT_OBJECT_MESSAGE = `has an "mcp" or "mcp.servers" that is not an object${LEFT_UNCHANGED}`;

export type JsoncDocument = { text: string; root: Record<string, unknown> };

/** Parses JSONC (comments and trailing commas allowed); `null` for anything that is not an object at the root. */
export const parseDocument = (text: string): JsoncDocument | null => {
  const unmarked = text.startsWith(BYTE_ORDER_MARK) ? text.slice(BYTE_ORDER_MARK.length) : text;
  const errors: ParseError[] = [];
  const value = parse(unmarked, errors, { allowTrailingComma: true });
  // Nothing but whitespace or comments is "no value yet": the comments stay, an empty object follows them.
  const isBlank = value === undefined && errors.every(({ error }) => error === ParseErrorCode.ValueExpected);
  if (errors.length > 0 && !isBlank) return null;
  if (isBlank) return { text: `${unmarked.trimEnd()}${lineEnding(unmarked)}${EMPTY_DOCUMENT}`.trimStart(), root: {} };
  const root = resolveConfigObject(value);
  return root === null ? null : { text: unmarked, root };
};

/** A V1 server entry: an object saying how to start or reach the server. Global options (`timeout`, …) are not. */
const SERVER_ENTRY_KEYS = ['type', 'command', 'url'] as const;

const isLegacyServerEntry = (value: unknown): boolean => {
  const entry = resolveConfigObject(value);
  return entry !== null && SERVER_ENTRY_KEYS.some((key) => key in entry);
};

export const detectLayout = (root: Record<string, unknown>): McpLayout => {
  const mcp = root[MCP_KEY];
  if (mcp === undefined) return McpLayout.enum.fresh;
  const section = resolveConfigObject(mcp);
  if (section === null) return McpLayout.enum.malformed;
  if (!(SERVERS_KEY in section))
    return Object.values(section).some(isLegacyServerEntry) ? McpLayout.enum.v1 : McpLayout.enum.fresh;
  return resolveConfigObject(section[SERVERS_KEY]) === null ? McpLayout.enum.malformed : McpLayout.enum.v2;
};

const LAYOUT_REFUSALS = {
  [McpLayout.enum.fresh]: null,
  [McpLayout.enum.v2]: null,
  [McpLayout.enum.v1]: OPENCODE_V1_LAYOUT_MESSAGE,
  [McpLayout.enum.malformed]: OPENCODE_SERVERS_NOT_OBJECT_MESSAGE,
} as const satisfies Record<McpLayout, string | null>;

/** Why a layout cannot be edited; `null` when it can. */
export const layoutRefusal = (layout: McpLayout): string | null => LAYOUT_REFUSALS[layout];

const editPath = (text: string, path: readonly string[], value: unknown): string =>
  applyEdits(
    text,
    modify(text, [...path], value, {
      formattingOptions: { insertSpaces: true, tabSize: 2, eol: lineEnding(text) },
    }),
  );

const editAt = (text: string, name: string, value: unknown): string => editPath(text, [...SERVERS_PATH, name], value);

/** Where the next token after `offset` that is not a space or a comment starts, when it is a comma. */
const commaAfter = (text: string, offset: number): number | null => {
  const scanner = createScanner(text, true);
  scanner.setPosition(offset);
  return scanner.scan() === SyntaxKind.CommaToken ? scanner.getTokenOffset() : null;
};

const removal = (offset: number, end: number): Edit => ({ offset, length: end - offset, content: '' });

const BLANK = /^[ \t]*$/;
const LINE_REST = /^[ \t]*\r?\n/;

/** The whole line `[start, end)` stands on, line break included, when nothing else is on it; else just the span. */
const spanOrLine = (text: string, start: number, end: number): Edit => {
  const lineBegin = text.lastIndexOf(LF, start - 1) + 1;
  const rest = LINE_REST.exec(text.slice(end));
  const isAlone = rest !== null && BLANK.test(text.slice(lineBegin, start));
  return isAlone ? removal(lineBegin, end + rest[0].length) : removal(start, end);
};

/** The edits that take out one property and the one comma that separates it, and nothing else: every comment and
 *  every other value stays (the library's own removal also takes everything back to the previous value). */
const propertyRemoval = (text: string, property: Node, previous: Node | undefined): Edit[] => {
  const end = property.offset + property.length;
  const after = commaAfter(text, end);
  if (after !== null && BLANK.test(text.slice(end, after))) return [spanOrLine(text, property.offset, after + 1)];
  const before = after ?? (previous ? commaAfter(text, previous.offset + previous.length) : null);
  return [...(before === null ? [] : [removal(before, before + 1)]), spanOrLine(text, property.offset, end)];
};

/** The document without the property at `path`; comments, other keys and formatting stay as they were. */
export const withoutPathText = (text: string, path: readonly string[]): string => {
  const tree = parseTree(text);
  const property = tree ? findNodeAtLocation(tree, [...path])?.parent : undefined;
  const siblings = property?.parent?.children ?? [];
  if (!property) return text;
  return applyEdits(text, propertyRemoval(text, property, siblings[siblings.indexOf(property) - 1]));
};

/** The document with `mcp.servers.<name>` set to `entry`; comments, other keys and formatting stay as they were. */
export const withServerText = (text: string, name: string, entry: Record<string, unknown>): string =>
  editAt(text, name, entry);

/** The document without `mcp.servers.<name>`, or `null` when there is no such entry. */
export const withoutServerText = (document: JsoncDocument, name: string): string | null => {
  const servers = resolveConfigObject(resolveConfigObject(document.root[MCP_KEY])?.[SERVERS_KEY]);
  return servers !== null && name in servers ? withoutPathText(document.text, [...SERVERS_PATH, name]) : null;
};

/** The text ending in a line break, in the document's own style. */
export const withFinalNewline = (text: string): string => (text.endsWith(LF) ? text : `${text}${lineEnding(text)}`);
