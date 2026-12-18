import type { DashboardFrame, FrameInit } from '../../models/dashboard-bridge.js';
import { escapeHtml } from './auth-pages.js';
import {
  UI_APP_CSS_PATH,
  UI_CORE_SCRIPT_PATH,
  UI_FRAME_SCRIPT_PATH,
  UI_MONEY_SCRIPT_PATH,
  UI_ROOT_PATH,
} from './auth-paths.js';
import { renderVendorHead } from './vendor-head.js';

export const FRAME_INIT_ELEMENT_ID = 'patty-init';

const ASSETS_PATH = `${UI_ROOT_PATH}/assets/`;

// `<` is escaped so no dashboard-controlled setting can close the script element it is written in.
const jsonForScriptElement = (init: FrameInit): string => JSON.stringify(init).replaceAll('<', '\\u003c');

/** The full page of an agent-saved dashboard: PATTY's fixed head, then the fragment as it was saved. */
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

const FRAME_CSP_SANDBOX = 'sandbox allow-scripts';

/**
 * The frame page's headers (ADR-041 §1, §2). `origin` is the request's own, written out: `'self'` is unreliable in a
 * document whose origin is opaque.
 */
export const frameHeaders = (origin: string): Record<string, string> => {
  const assets = `${origin}${ASSETS_PATH}`;
  return {
    'content-security-policy': [
      FRAME_CSP_SANDBOX,
      "default-src 'none'",
      `script-src 'unsafe-inline' ${assets}`,
      `style-src 'unsafe-inline' ${assets}`,
      `font-src ${assets}`,
      'img-src data: blob:',
      "connect-src 'none'",
      "frame-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
      "frame-ancestors 'self'",
    ].join('; '),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  };
};

const SAFE_ORIGIN_PATTERN = /^https?:\/\/(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::\d{1,5})?$/;

/** The request's origin, only when it is plain enough to write into a header. */
export const isSafeOrigin = (origin: string): boolean => SAFE_ORIGIN_PATTERN.test(origin);
