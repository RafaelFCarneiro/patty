export const REFERRER_POLICY_HEADER = 'referrer-policy';
export const NO_STORE = { 'cache-control': 'no-store' } as const;
export const CSP_HEADER = 'content-security-policy';
export const SAME_ORIGIN_ANCESTORS = "frame-ancestors 'self'";
// `frame-src` also governs where a frame of the page may navigate, so a dashboard cannot leave PATTY.
export const SHELL_POLICY = `${SAME_ORIGIN_ANCESTORS}; frame-src 'self'`;
export const SEVERED_OPENER = { 'cross-origin-opener-policy': 'same-origin' } as const;
export const NO_SNIFF = { 'x-content-type-options': 'nosniff' } as const;
// The CSP covers neither WebRTC nor preconnect. Only Chromium 152 and later enforce this; other browsers ignore it.
export const OWN_ORIGIN_CONNECTIONS = { 'connection-allowlist': '(response-origin)' } as const;
