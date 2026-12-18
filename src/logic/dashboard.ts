import { Script as VmScript } from 'node:vm';
import * as R from 'remeda';
import {
  HTML_DOCUMENT_ROOT_PATTERN,
  SKIPPED_SCRIPT_TYPES,
  SCRIPT_TAG_PATTERN,
  ATTRIBUTE_PATTERN,
  type ScriptTag,
  EXTERNAL_SCRIPT_ISSUE,
  DashboardSource,
  type Dashboard,
} from '../models/dashboard.js';
import {
  BRIDGE_PROTOCOL_VERSION,
  FRAME_API_RULES,
  FRAME_THEME,
  frameApiIssue,
  type FrameApiRule,
  type FrameInit,
} from '../models/dashboard-bridge.js';
import type { Currency } from '../models/money.js';

export const findHtmlValidationIssues = (html: string): string[] => [
  ...(isNonEmptyContent(html) ? [] : ['content must not be empty']),
  ...(hasHtmlDocumentRoot(html)
    ? [
        'content must be a fragment (sections + script) — remove the <!doctype>/<html> root; the shell (GET /ui) now provides it',
      ]
    : []),
  ...findExternalScriptIssues(html),
  ...findScriptSyntaxIssues(html),
  ...findFrameApiIssues(html),
];

const isNonEmptyContent = (html: string): boolean => html.trim().length > 0;

const hasHtmlDocumentRoot = (html: string): boolean => HTML_DOCUMENT_ROOT_PATTERN.test(html);

const parseScriptTag = (match: RegExpMatchArray): ScriptTag => ({ attributes: match[1] ?? '', body: match[2] ?? '' });

const normalizeScriptType = (rawType: string): string => (rawType.split(';')[0] ?? '').trim().toLowerCase();

const parseAttributes = (attributes: string): Map<string, string | true> => {
  return new Map(
    R.pipe(
      [...attributes.matchAll(ATTRIBUTE_PATTERN)],
      R.filter(([, name]) => !!name),
      R.map(
        ([, name, doubleQuoted, singleQuoted, unquoted]) =>
          [name!.toLowerCase(), (doubleQuoted ?? singleQuoted ?? unquoted ?? true) as string | true] as const,
      ),
      R.uniqueBy(([key]) => key),
    ),
  );
};

const isCheckableInlineScript = (script: ScriptTag): boolean => {
  const attributes = parseAttributes(script.attributes);
  if (attributes.has('src')) return false;
  const rawType = attributes.get('type');
  const type = typeof rawType === 'string' ? normalizeScriptType(rawType) : undefined;
  return !type || !SKIPPED_SCRIPT_TYPES.includes(type);
};

const hasExternalSrc = (script: ScriptTag): boolean => parseAttributes(script.attributes).has('src');

const findExternalScriptIssues = (html: string): string[] =>
  R.pipe(
    [...html.matchAll(SCRIPT_TAG_PATTERN)],
    R.map(parseScriptTag),
    R.filter(hasExternalSrc),
    R.map(R.constant(EXTERNAL_SCRIPT_ISSUE)),
  );

const findScriptSyntaxError = (script: ScriptTag): string | null => {
  try {
    new VmScript(script.body);
    return null;
  } catch (error) {
    return `inline <script> has a syntax error: ${(error as Error).message}`;
  }
};

const findScriptSyntaxIssues = (html: string): string[] =>
  R.pipe(
    [...html.matchAll(SCRIPT_TAG_PATTERN)],
    R.map(parseScriptTag),
    R.filter(isCheckableInlineScript),
    R.map(findScriptSyntaxError),
    R.filter(R.isNonNull),
  );

const scriptBodiesOf = (html: string): string[] =>
  R.pipe([...html.matchAll(SCRIPT_TAG_PATTERN)], R.map(parseScriptTag), R.map(R.prop('body')));

const usesFrameApi =
  (bodies: readonly string[]) =>
  (rule: FrameApiRule): boolean =>
    bodies.some((body) => rule.pattern.test(body));

/** A hint, not the guard: the frame's sandbox and CSP stop these calls whatever the code hides them behind. */
export const findFrameApiIssues = (html: string): string[] =>
  R.pipe(FRAME_API_RULES, R.filter(usesFrameApi(scriptBodiesOf(html))), R.map(frameApiIssue));

/** Only an agent-saved dashboard is framed; a bundled one is PATTY's own code and runs in the shell. */
export const isFramed = (dashboard: Dashboard): boolean => dashboard.source === DashboardSource.enum.inline;

const toFrameCurrency = ({ code, symbol, decimals }: Currency) => ({ code, symbol, decimals });

export const buildFrameInit = (facts: {
  dashboard: string;
  locale: FrameInit['locale'];
  baseCurrency: FrameInit['baseCurrency'];
  currencies: readonly Currency[];
}): FrameInit => ({
  protocol: BRIDGE_PROTOCOL_VERSION,
  dashboard: facts.dashboard,
  locale: facts.locale,
  baseCurrency: facts.baseCurrency,
  currencies: facts.currencies.map(toFrameCurrency),
  theme: FRAME_THEME,
});
