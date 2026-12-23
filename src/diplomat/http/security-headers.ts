// Header names and values that more than one kind of page sends.
export const CSP_HEADER = 'content-security-policy';
export const SAME_ORIGIN_ANCESTORS = "frame-ancestors 'self'";
export const SEVERED_OPENER = { 'cross-origin-opener-policy': 'same-origin' } as const;
export const NO_SNIFF = { 'x-content-type-options': 'nosniff' } as const;
