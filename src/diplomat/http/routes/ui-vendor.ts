import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  VENDOR_ASSETS_PATH,
  VENDOR_CONTENT_TYPES,
  VENDOR_FONT_FILE_PATTERN,
  VENDOR_FONT_PARAM,
  VENDOR_PACKAGES,
  type VendorPackage,
} from '../vendor-assets.js';
import { STATUS } from '../../../common/errors.js';
import { CACHE_CONTROL_NO_CACHE } from '../respond.js';
import { readCachedBytes } from '../ui-files.js';

const requireFromHere = createRequire(import.meta.url);

// The package's own folder: its main entry sits somewhere inside it, and a package's `exports` may hide package.json.
const packageFolder = (packageName: string): string => {
  const hasName = (folder: string): boolean => {
    try {
      return (
        (JSON.parse(readFileSync(join(folder, 'package.json'), 'utf-8')) as { name?: string }).name === packageName
      );
    } catch {
      return false;
    }
  };
  let folder = dirname(requireFromHere.resolve(packageName));
  while (!hasName(folder) && dirname(folder) !== folder) folder = dirname(folder);
  return folder;
};

// A font is fetched in CORS mode from a frame whose origin is opaque, so its answer has to be readable by any origin.
const ANY_ORIGIN = '*';

const sendVendorFile = async (reply: FastifyReply, path: string, isFont: boolean): Promise<FastifyReply> => {
  const contentType = VENDOR_CONTENT_TYPES[extname(path)];
  const bytes = await readCachedBytes(path).catch(() => null);
  if (contentType === undefined || bytes === null) return reply.code(STATUS.notFound).send();
  const answer = reply.header('cache-control', CACHE_CONTROL_NO_CACHE);
  return (isFont ? answer.header('access-control-allow-origin', ANY_ORIGIN) : answer).type(contentType).send(bytes);
};

const registerPackage = (app: FastifyInstance, vendor: VendorPackage): void => {
  const root = join(packageFolder(vendor.packageName), vendor.root);
  const served = `${VENDOR_ASSETS_PATH}/${vendor.directory}`;
  vendor.files.forEach((file) => {
    app.get(`${served}/${file}`, async (_req, reply) => sendVendorFile(reply, join(root, file), false));
  });
  vendor.folders.forEach((folder) => {
    app.get(`${served}/${folder}/:${VENDOR_FONT_PARAM}`, async (req, reply) => {
      const file = (req.params as Record<string, string>)[VENDOR_FONT_PARAM] ?? '';
      if (!VENDOR_FONT_FILE_PATTERN.test(file)) return reply.code(STATUS.notFound).send();
      return sendVendorFile(reply, join(root, folder, file), true);
    });
  });
};

export const registerVendorRoutes = (app: FastifyInstance): void => {
  VENDOR_PACKAGES.forEach((vendor) => registerPackage(app, vendor));
};
