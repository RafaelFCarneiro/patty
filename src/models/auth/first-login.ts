import { z } from 'zod';
import type { Consent, GrantChoice } from './grant.js';
import type { ClaimOwnerInput } from './password.js';

/** The sign-in request a page opened by a stdio process approves along with the claim. */
export type SetupApproval = GrantChoice & { userCode: string };

/** The claim, and — from a page a stdio process opened, consent left ticked — the approval of its request. */
export type ClaimFromSetupInput = ClaimOwnerInput & { approval: SetupApproval | null };

/** What the page a stdio process opened shows: the request to approve, while it is still answerable. */
export type OpenedSetup = { consent: Consent | null };

/** How a refused claim is shown: the form again, a final answer, or the final answer that a newer page exists. */
export const SetupRefusal = z.enum(['retry', 'final', 'newer_page']);
export type SetupRefusal = z.infer<typeof SetupRefusal>;
