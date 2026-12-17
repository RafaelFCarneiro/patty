import { err, ok, type Result } from 'neverthrow';
import { PACKAGE_SPEC } from '../../models/package.js';
import { ServiceVersion } from '../../models/service.js';
import { execCommand, type Exec } from './exec.js';

/** npm's latest published version of the package, without installing it. `npmCli` is the npm CLI npx was started
 *  with (`npm_execpath`), run by this Node; without it, `npm` from PATH. */
export const latestPublished = async (
  npmCli: string | undefined,
  exec: Exec = execCommand,
): Promise<Result<string, string>> => {
  const args = ['view', PACKAGE_SPEC, 'version'];
  const printed = await (npmCli === undefined ? exec('npm', args) : exec(process.execPath, [npmCli, ...args]));
  return printed.andThen((text) => {
    const version = ServiceVersion.safeParse(text.trim());
    return version.success ? ok(version.data) : err(`npm answered no version for ${PACKAGE_SPEC}: ${text.trim()}`);
  });
};
