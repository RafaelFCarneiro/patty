import { VENDOR_HEAD, VendorTag } from '../../models/vendor-assets.js';

/** The `<head>` tags that load the vendor files; the shell defers its scripts, a frame runs them where they stand. */
export const renderVendorHead = (options: { deferScripts: boolean }): string =>
  VENDOR_HEAD.map(({ kind, path }) =>
    kind === VendorTag.style
      ? `<link rel="stylesheet" href="${path}" />`
      : `<script${options.deferScripts ? ' defer' : ''} src="${path}"></script>`,
  ).join('\n    ');
