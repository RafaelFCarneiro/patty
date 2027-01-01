import { withRemedyHint, type AppError } from '../../common/errors.js';
import type { Remedy } from '../../models/remedy.js';
import type { HttpMethod } from './openapi.js';

/**
 * The route that performs each domain operation a rejected call is told to use instead. The route definitions take
 * their method and path from here (`...REMEDY_ROUTE.pay_bill`), so each path is typed once and a hint can never drift
 * from the route it names. A leaf module (no route or respond import): `respond.ts` needs it, and the route modules
 * need `respond.ts`.
 */
export const REMEDY_ROUTE = {
  pay_bill: { method: 'post', path: '/api/bills/pay' },
  revert_bill_payment: { method: 'post', path: '/api/bills/revert' },
  create_credit_card: { method: 'post', path: '/api/credit-cards' },
  update_credit_card: { method: 'patch', path: '/api/credit-cards/:name' },
  delete_credit_card: { method: 'delete', path: '/api/credit-cards/:name' },
  update_account_transaction: { method: 'patch', path: '/api/accounts/transactions/:id' },
  update_card_transaction: { method: 'patch', path: '/api/credit-cards/transactions/:id' },
  delete_account_transaction: { method: 'delete', path: '/api/accounts/transactions/:id' },
  delete_card_transaction: { method: 'delete', path: '/api/credit-cards/transactions/:id' },
  delete_account: { method: 'delete', path: '/api/accounts/:name' },
  create_budget: { method: 'post', path: '/api/budgets' },
  delete_budget: { method: 'delete', path: '/api/budgets/:id' },
  delete_category: { method: 'delete', path: '/api/categories/:name' },
  delete_sub_category: { method: 'delete', path: '/api/sub-categories/:name' },
  delete_tag: { method: 'delete', path: '/api/tags/:id' },
  delete_dashboard: { method: 'delete', path: '/api/dashboards/:name' },
  delete_investment_event: { method: 'delete', path: '/api/investment-events/:id' },
  delete_asset: { method: 'delete', path: '/api/assets/:asset' },
  delete_asset_price: { method: 'delete', path: '/api/assets/:asset/prices/:asOf' },
} as const satisfies Record<Remedy, { method: HttpMethod; path: string }>;

/** `"METHOD /path"` of the route that performs the remedy. */
export const remedyRoute = (remedy: Remedy): string => {
  const { method, path } = REMEDY_ROUTE[remedy];
  return `${method.toUpperCase()} ${path}`;
};

export const remedyHint = (remedy: Remedy): string => `use ${remedyRoute(remedy)}`;

/** The error as a REST reply shows it: a `remedy` becomes `hint: "use <METHOD /route>"`. */
export const withRouteHint = (error: AppError) => withRemedyHint(error, remedyHint);
