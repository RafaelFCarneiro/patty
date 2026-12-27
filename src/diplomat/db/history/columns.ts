import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import {
  HistoryScalar,
  SnapshotKind,
  type HistoryField,
  type HistoryName,
  type SnapshotValue,
  type SnapshotValues,
} from '../../../models/history.js';
import type { Tx } from '../driver.js';

export type Row = Record<string, unknown>;

export type Named = (tx: Tx, userId: string, id: string) => Promise<HistoryName | undefined>;

export const INTERNAL = 'internal';

export type ColumnRule =
  | typeof INTERNAL
  | { kind: typeof SnapshotKind.enum.scalar; field: HistoryField }
  | { kind: typeof SnapshotKind.enum.content; field: HistoryField }
  | { kind: typeof SnapshotKind.enum.reference; field: HistoryField; named: Named };

/** Every column of a table, so a new one does not compile until someone says what history makes of it. */
export type TableRules<Table extends SQLiteTable> = Record<keyof Table['_']['columns'], ColumnRule>;

export type RecordedTable = { table: SQLiteTable; rules: Readonly<Record<string, ColumnRule>> };

export const shown = (field: HistoryField): ColumnRule => ({ kind: SnapshotKind.enum.scalar, field });

export const refers = (field: HistoryField, named: Named): ColumnRule => ({
  kind: SnapshotKind.enum.reference,
  field,
  named,
});

/** Only that it changed: the value itself is never copied into history. */
export const contentOnly = (field: HistoryField): ColumnRule => ({ kind: SnapshotKind.enum.content, field });

const valueOf = async (
  tx: Tx,
  userId: string,
  rule: Exclude<ColumnRule, typeof INTERNAL>,
  stored: unknown,
): Promise<SnapshotValue> => {
  if (rule.kind === SnapshotKind.enum.reference) {
    const id = String(stored);
    return { kind: rule.kind, ref: { id, ...((await rule.named(tx, userId, id)) ?? { name: id }) } };
  }
  return rule.kind === SnapshotKind.enum.content
    ? { kind: SnapshotKind.enum.content, content: String(stored) }
    : { kind: SnapshotKind.enum.scalar, value: HistoryScalar.parse(stored) };
};

const isEmpty = (stored: unknown): boolean => stored === null || stored === undefined || stored === '';

export const valuesOf = async (
  tx: Tx,
  userId: string,
  rules: RecordedTable['rules'],
  row: Row,
): Promise<SnapshotValues> => {
  const values: SnapshotValues = {};
  for (const [column, rule] of Object.entries(rules)) {
    if (rule === INTERNAL || isEmpty(row[column])) continue;
    values[rule.field] = await valueOf(tx, userId, rule, row[column]);
  }
  return values;
};
