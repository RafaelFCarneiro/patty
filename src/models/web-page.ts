import { z } from 'zod';

export const WebPageState = z.enum(['open', 'waiting', 'off']);
export type WebPageState = z.infer<typeof WebPageState>;

export const WebPageCause = z.enum(['open', 'opening', 'port_in_use', 'turned_off', 'background_service', 'failed']);
export type WebPageCause = z.infer<typeof WebPageCause>;

export const WebPageSchema = z.object({
  state: WebPageState,
  message: z.string().optional().describe('Why the web page is not open, in plain words; absent when it is'),
});
export type WebPage = z.infer<typeof WebPageSchema>;

const { open, waiting, off } = WebPageState.enum;

/** No sentence names an address, a port number or a command: the proxy listener answers them too. */
export const WEB_PAGE_BY_CAUSE = {
  open: { state: open },
  opening: { state: waiting, message: 'PATTY is opening its web page right now.' },
  port_in_use: {
    state: waiting,
    message:
      'Another program has the port. PATTY opens its web page by itself when the port is free. If that program is ' +
      'another PATTY, the dashboards may already be open there.',
  },
  turned_off: { state: off, message: 'The web page is turned off for this PATTY.' },
  background_service: {
    state: off,
    message:
      "PATTY's background service is set up to open the dashboards on this computer. If they don't open, the " +
      'service may not be running.',
  },
  failed: { state: off, message: "PATTY could not open its web page. The reason is in PATTY's log." },
} as const satisfies Record<WebPageCause, WebPage>;

export const PORT_RETRY_MS = 5000;
