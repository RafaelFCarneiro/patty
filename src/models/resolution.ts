export type Named = { id: string; name: string };

export type Resolution<T extends Named> =
  | { kind: 'found'; entity: T }
  | { kind: 'none'; query: string; candidates: string[] }
  | { kind: 'ambiguous'; query: string; candidates: string[] };

// An input that names an existing entity says it takes the id too: descriptions are all an agent reads.
export const ACCOUNT_REF_DESCRIPTION = 'Account name or id';
export const CATEGORY_REF_DESCRIPTION = 'Category name or id';
export const CARD_REF_DESCRIPTION = 'Credit card name or id';
export const ACCOUNT_FILTER_DESCRIPTION = 'Filter by account name or id';
export const CATEGORY_FILTER_DESCRIPTION = 'Filter by category name or id';
