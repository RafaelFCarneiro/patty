import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// A bundled dashboard is its markup (<name>.html) and its script, a file beside it.
const DASHBOARDS_DIR = fileURLToPath(new URL('../../../ui/dashboards/', import.meta.url));

export const DASHBOARDS = readdirSync(DASHBOARDS_DIR)
  .filter((file) => file.endsWith('.html'))
  .map((file) => file.replace(/\.html$/, ''));

export const markupPathOf = (name: string) => `${DASHBOARDS_DIR}${name}.html`;
export const scriptPathOf = (name: string) => `${DASHBOARDS_DIR}${name}.js`;

export const markupOf = (name: string) => readFileSync(markupPathOf(name), 'utf-8');
export const scriptFileOf = (name: string): string | null =>
  existsSync(scriptPathOf(name)) ? readFileSync(scriptPathOf(name), 'utf-8') : null;

/** The whole page as one document, the script file in a `<script>` element; never silently without its script. */
export const dashboardSource = (name: string): string => {
  const script = scriptFileOf(name);
  if (script === null) throw new Error(`${name} has no script to read`);
  return `${markupOf(name)}<script>\n${script}</script>\n`;
};
