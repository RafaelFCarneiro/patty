/** Preloaded into a spawned PATTY (`--import`), so the wait for a held port takes milliseconds in a test. */
import { PORT_RETRY_MS } from '../../../src/models/web-page.js';

const SHORT_RETRY_MS = 100;
const realSetTimeout = globalThis.setTimeout;

globalThis.setTimeout = ((handler: () => void, delay?: number) =>
  realSetTimeout(handler, delay === PORT_RETRY_MS ? SHORT_RETRY_MS : delay)) as unknown as typeof setTimeout;
