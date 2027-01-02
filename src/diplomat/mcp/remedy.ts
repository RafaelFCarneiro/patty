import { withRemedyHint, type AppError } from '../../common/errors.js';
import type { Remedy } from '../../models/remedy.js';
import { ToolName } from './tool-name.js';

/** The MCP tool that performs each domain operation a rejected call is told to use instead. */
const REMEDY_TOOL = {
  pay_bill: ToolName.enum.pay_bill,
  revert_bill_payment: ToolName.enum.revert_bill_payment,
  create_credit_card: ToolName.enum.create_credit_card,
  update_credit_card: ToolName.enum.update_credit_card,
  delete_credit_card: ToolName.enum.delete_credit_card,
  update_account_transaction: ToolName.enum.update_account_transaction,
  update_card_transaction: ToolName.enum.update_card_transaction,
  delete_account_transaction: ToolName.enum.delete_account_transaction,
  delete_card_transaction: ToolName.enum.delete_card_transaction,
  delete_account: ToolName.enum.delete_account,
  create_budget: ToolName.enum.create_budget,
  delete_budget: ToolName.enum.delete_budget,
  delete_category: ToolName.enum.delete_category,
  delete_sub_category: ToolName.enum.delete_sub_category,
  delete_tag: ToolName.enum.delete_tag,
  delete_dashboard: ToolName.enum.delete_dashboard,
  delete_investment_event: ToolName.enum.delete_investment_event,
  delete_asset: ToolName.enum.delete_asset,
  delete_asset_price: ToolName.enum.delete_asset_price,
} as const satisfies Record<Remedy, ToolName>;

export const remedyHint = (remedy: Remedy): string => `use ${REMEDY_TOOL[remedy]}`;

/** The error as an MCP reply shows it: a `remedy` becomes `hint: "use <tool>"`. */
export const withToolHint = (error: AppError) => withRemedyHint(error, remedyHint);
