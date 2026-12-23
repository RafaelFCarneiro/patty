import * as R from 'remeda';
import { FRAME_SANDBOX_TOKENS, type DashboardFrame, type FrameInit } from '../../models/dashboard-bridge.js';
import { escapeHtml } from './auth-pages.js';
import {
  UI_APP_CSS_PATH,
  UI_CORE_SCRIPT_PATH,
  UI_FRAME_SCRIPT_PATH,
  UI_MONEY_SCRIPT_PATH,
  UI_ROOT_PATH,
} from './auth-paths.js';
import { renderVendorHead } from './vendor-head.js';

const FRAME_INIT_ELEMENT_ID = 'patty-init';

const ASSETS_PATH = `${UI_ROOT_PATH}/assets/`;

// `<` is escaped so no dashboard-controlled setting can close the script element it is written in.
const jsonForScriptElement = (init: FrameInit): string => JSON.stringify(init).replaceAll('<', '\\u003c');

export const renderFramePage = (frame: DashboardFrame): string =>
  `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(frame.init.dashboard)}</title>
    ${renderVendorHead({ deferScripts: false })}
    <link rel="stylesheet" href="${UI_APP_CSS_PATH}" />
    <script src="${UI_MONEY_SCRIPT_PATH}"></script>
    <script src="${UI_CORE_SCRIPT_PATH}"></script>
    <script type="application/json" id="${FRAME_INIT_ELEMENT_ID}">${jsonForScriptElement(frame.init)}</script>
    <script src="${UI_FRAME_SCRIPT_PATH}"></script>
  </head>
  <body class="in-frame">
    <main id="content">${frame.html}</main>
  </body>
</html>
`;

export const CSP_HEADER = 'content-security-policy';
export const SEVERED_OPENER = { 'cross-origin-opener-policy': 'same-origin' } as const;
export const SAME_ORIGIN_ANCESTORS = "frame-ancestors 'self'";

// Origins are written out: `'self'` is unreliable in a document with an opaque origin.
export const frameHeaders = (origins: readonly string[]): Record<string, string> => {
  const assets = R.unique(origins)
    .map((origin) => `${origin}${ASSETS_PATH}`)
    .join(' ');
  return {
    [CSP_HEADER]: [
      `sandbox ${FRAME_SANDBOX_TOKENS}`,
      "default-src 'none'",
      `script-src 'unsafe-inline' ${assets}`,
      `style-src 'unsafe-inline' ${assets}`,
      `font-src ${assets}`,
      'img-src data: blob:',
      "connect-src 'none'",
      "frame-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
      SAME_ORIGIN_ANCESTORS,
    ].join('; '),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  };
};

const SAFE_ORIGIN_PATTERN = /^https?:\/\/(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::\d{1,5})?$/;

export const isSafeOrigin = (origin: string): boolean => SAFE_ORIGIN_PATTERN.test(origin);
