import { withRemedyHint, type AppError } from '../../common/errors.js';
import { Remedy } from '../../models/remedy.js';
import type { HttpMethod } from './openapi.js';

/** Operations with no REST route (`docs/architecture.md` § Tool surface): a REST error never names them. */
const MCP_ONLY_REMEDIES = [Remedy.enum.delete_budget] as const satisfies readonly Remedy[];
type RoutedRemedy = Exclude<Remedy, (typeof MCP_ONLY_REMEDIES)[number]>;
const isRouted = (remedy: Remedy): remedy is RoutedRemedy => !(MCP_ONLY_REMEDIES as readonly Remedy[]).includes(remedy);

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
  delete_category: { method: 'delete', path: '/api/categories/:name' },
  delete_sub_category: { method: 'delete', path: '/api/sub-categories/:name' },
  delete_tag: { method: 'delete', path: '/api/tags/:id' },
  delete_dashboard: { method: 'delete', path: '/api/dashboards/:name' },
  delete_investment_event: { method: 'delete', path: '/api/investment-events/:id' },
  delete_asset: { method: 'delete', path: '/api/assets/:asset' },
  delete_asset_price: { method: 'delete', path: '/api/assets/:asset/prices/:asOf' },
} as const satisfies Record<RoutedRemedy, { method: HttpMethod; path: string }>;

/** `"METHOD /path"` of the route that performs the remedy; undefined for an operation with no REST route. */
export const remedyRoute = (remedy: Remedy): string | undefined => {
  if (!isRouted(remedy)) return undefined;
  const { method, path } = REMEDY_ROUTE[remedy];
  return `${method.toUpperCase()} ${path}`;
};

export const remedyHint = (remedy: Remedy): string | undefined => {
  const route = remedyRoute(remedy);
  return route === undefined ? undefined : `use ${route}`;
};

/** The error as a REST reply shows it: a `remedy` becomes `hint: "use <METHOD /route>"`. */
export const withRouteHint = (error: AppError) => withRemedyHint(error, remedyHint);
