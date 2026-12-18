import { z } from 'zod';
import { UI_ROOT_PATH } from '../../models/auth/origin.js';
import { CSS_CONTENT_TYPE, JS_CONTENT_TYPE } from './ui-files.js';

export const VENDOR_ASSETS_PATH = `${UI_ROOT_PATH}/assets/vendor`;

export type VendorPackage = {
  directory: string;
  packageName: string;
  root: string;
  files: readonly string[];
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
  '.js': JS_CONTENT_TYPE,
  '.css': CSS_CONTENT_TYPE,
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};

const servedPath = (vendor: VendorPackage, file: string): string => `${VENDOR_ASSETS_PATH}/${vendor.directory}/${file}`;

export const VENDOR_FONT_ROUTE_PATTERNS: readonly string[] = VENDOR_PACKAGES.flatMap((vendor) =>
  vendor.folders.map((folder) => servedPath(vendor, `${folder}/:${VENDOR_FONT_PARAM}`)),
);

export const VENDOR_ROUTE_PATTERNS: readonly string[] = [
  ...VENDOR_PACKAGES.flatMap((vendor) => vendor.files.map((file) => servedPath(vendor, file))),
  ...VENDOR_FONT_ROUTE_PATTERNS,
];

export const VendorTag = z.enum(['style', 'script']);
export type VendorTag = z.infer<typeof VendorTag>;

const vendorTag = (kind: VendorTag, directory: string, file: string) => ({
  kind,
  path: `${VENDOR_ASSETS_PATH}/${directory}/${file}`,
});

export const VENDOR_HEAD = [
  vendorTag(VendorTag.enum.style, 'flatpickr', 'flatpickr.min.css'),
  vendorTag(VendorTag.enum.style, 'flatpickr', 'themes/dark.css'),
  vendorTag(VendorTag.enum.style, 'fontawesome', 'css/all.min.css'),
  ...FONTSOURCE_WEIGHTS.map((weight) => vendorTag(VendorTag.enum.style, 'plus-jakarta-sans', `${weight}.css`)),
  vendorTag(VendorTag.enum.script, 'chart.js', 'chart.umd.min.js'),
  vendorTag(VendorTag.enum.script, 'flatpickr', 'flatpickr.min.js'),
  vendorTag(VendorTag.enum.script, 'flatpickr', 'l10n/pt.js'),
  vendorTag(VendorTag.enum.script, 'flatpickr', 'l10n/es.js'),
] as const;
