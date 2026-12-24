import { z } from 'zod';

export const WebPageState = z.enum(['open', 'waiting', 'off']);
export type WebPageState = z.infer<typeof WebPageState>;

/** Where this process's web page stands: open, or the one reason it is not. */
export const WebPageStanding = z.enum(['open', 'opening', 'port_in_use', 'turned_off', 'background_service', 'failed']);
export type WebPageStanding = z.infer<typeof WebPageStanding>;

export const WebPageSchema = z.object({
  state: WebPageState,
  message: z.string().optional().describe('Why the web page is not open, in plain words; absent when it is'),
});
export type WebPage = z.infer<typeof WebPageSchema>;

const { open, waiting, off } = WebPageState.enum;

/** No sentence names an address, a port number or a command: the proxy listener answers them too. */
export const WEB_PAGES = {
  open: { state: open },
  opening: { state: waiting, message: 'PATTY is opening its web page right now.' },
  port_in_use: {
    state: waiting,
    message:
      'Another program has the port. PATTY opens its web page by itself when the port is free. If that program is ' +
      'another PATTY, the dashboards may already be open there.',
  },
  turned_off: { state: off, message: 'The web page is turned off for this PATTY.' },
  background_service: { state: off, message: "PATTY's background service opens the dashboards on this computer." },
  failed: { state: off, message: "PATTY could not open its web page. The reason is in PATTY's log." },
} as const satisfies Record<WebPageStanding, WebPage>;

/** How long a process whose port is held waits before it tries again. */
export const PORT_RETRY_MS = 5000;
