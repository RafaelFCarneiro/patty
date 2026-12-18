import { VENDOR_HEAD, VendorTag } from './vendor-assets.js';

export const renderVendorHead = (options: { deferScripts: boolean }): string =>
  VENDOR_HEAD.map(({ kind, path }) =>
    kind === VendorTag.enum.style
      ? `<link rel="stylesheet" href="${path}" />`
      : `<script${options.deferScripts ? ' defer' : ''} src="${path}"></script>`,
  ).join('\n    ');
