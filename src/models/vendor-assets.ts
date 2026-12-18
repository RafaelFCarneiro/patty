import { UI_ROOT_PATH } from './auth/origin.js';

/** Third-party browser libraries PATTY serves itself, from its own dependencies, at fixed paths. */
export const VENDOR_ASSETS_PATH = `${UI_ROOT_PATH}/assets/vendor`;

export type VendorPackage = {
  /** The folder the library is served under. */
  directory: string;
  packageName: string;
  /** The folder inside the package that the served paths mirror; empty for the package root. */
  root: string;
  /** Files served by their exact path. */
  files: readonly string[];
  /** Folders whose font files are served by name (a stylesheet of the package points at them). */
  folders: readonly string[];
};

const FONTSOURCE_WEIGHTS = [300, 400, 500, 600, 700] as const;

export const VENDOR_PACKAGES: readonly VendorPackage[] = [
  { directory: 'chart.js', packageName: 'chart.js', root: 'dist', files: ['chart.umd.min.js'], folders: [] },
  {
    directory: 'flatpickr',
    packageName: 'flatpickr',
    root: 'dist',
    files: ['flatpickr.min.js', 'flatpickr.min.css', 'themes/dark.css', 'l10n/pt.js', 'l10n/es.js'],
    folders: [],
  },
  {
    directory: 'fontawesome',
    packageName: '@fortawesome/fontawesome-free',
    root: '',
    files: ['css/all.min.css'],
    folders: ['webfonts'],
  },
  {
    directory: 'plus-jakarta-sans',
    packageName: '@fontsource/plus-jakarta-sans',
    root: '',
    files: FONTSOURCE_WEIGHTS.map((weight) => `${weight}.css`),
    folders: ['files'],
  },
];

export const VENDOR_FONT_PARAM = 'file';
export const VENDOR_FONT_FILE_PATTERN = /^[a-z0-9-]+\.(woff2|woff|ttf)$/;

export const VENDOR_CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};

const servedPath = (vendor: VendorPackage, file: string): string => `${VENDOR_ASSETS_PATH}/${vendor.directory}/${file}`;

/** Every route pattern the vendor files are served on: the exact files, and one parameter route per font folder. */
export const VENDOR_ROUTE_PATTERNS: readonly string[] = VENDOR_PACKAGES.flatMap((vendor) => [
  ...vendor.files.map((file) => servedPath(vendor, file)),
  ...vendor.folders.map((folder) => servedPath(vendor, `${folder}/:${VENDOR_FONT_PARAM}`)),
]);

export const VendorTag = { style: 'style', script: 'script' } as const;
export type VendorTag = (typeof VendorTag)[keyof typeof VendorTag];

const vendorTag = (kind: VendorTag, directory: string, file: string) => ({
  kind,
  path: `${VENDOR_ASSETS_PATH}/${directory}/${file}`,
});

/** What the shell and a dashboard's frame load from the vendor files, in order. */
export const VENDOR_HEAD = [
  vendorTag(VendorTag.style, 'flatpickr', 'flatpickr.min.css'),
  vendorTag(VendorTag.style, 'flatpickr', 'themes/dark.css'),
  vendorTag(VendorTag.style, 'fontawesome', 'css/all.min.css'),
  ...FONTSOURCE_WEIGHTS.map((weight) => vendorTag(VendorTag.style, 'plus-jakarta-sans', `${weight}.css`)),
  vendorTag(VendorTag.script, 'chart.js', 'chart.umd.min.js'),
  vendorTag(VendorTag.script, 'flatpickr', 'flatpickr.min.js'),
  vendorTag(VendorTag.script, 'flatpickr', 'l10n/pt.js'),
  vendorTag(VendorTag.script, 'flatpickr', 'l10n/es.js'),
] as const;
