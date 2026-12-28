import type { TransactionRunner } from '@rfc0/effect-runner';
import * as R from 'remeda';
import * as historyAdapters from '../../../adapters/history.js';
import * as historyLogic from '../../../logic/history.js';
import type { DomainEntityTag, HistoryAction, RecordedChange, TouchedRecord } from '../../../models/history.js';
import type { Tx } from '../driver.js';
import type { EntityApplier } from '../effects.js';
import { historyActions, historyChanges } from '../schema.js';
import { RECORDED_ENTITIES, type RecordedEntity } from './entities.js';
import type { RecordDescription } from './records.js';

/** Rows per insert: well under SQLite's limit on bound parameters. */
export const CHANGES_PER_INSERT = 100;

type Noted = Pick<TouchedRecord, 'recordId' | 'before'> & { record: RecordDescription };

type Call = { action: HistoryAction; userId: string; noted: WeakMap<Tx, Map<string, Noted>> };

type Note = (tx: Tx, entity: RecordedEntity, recordId: string) => Promise<void>;

const noteOn =
  ({ userId, noted }: Call): Note =>
  async (tx, { record }, recordId) => {
    const records = noted.get(tx) ?? new Map<string, Noted>();
    noted.set(tx, records);
    const key = JSON.stringify([record.recordType, recordId]);
    if (records.has(key)) return;
    records.set(key, { record, recordId, before: await record.read(tx, userId, recordId) });
  };

const noting = (applier: EntityApplier, entity: RecordedEntity, userId: string, note: Note): EntityApplier => ({
  insert: async (tx, model, idempotencyKey) => {
    await note(tx, entity, entity.recordIdOf(model, userId));
    return applier.insert(tx, model, idempotencyKey);
  },
  update: async (tx, model) => {
    await note(tx, entity, entity.recordIdOf(model, userId));
    return applier.update(tx, model);
  },
  delete: async (tx, id, version) => {
    await note(tx, entity, id);
    return applier.delete(tx, id, version);
  },
  check: applier.check,
});

const changesOf = async (tx: Tx, userId: string, records: Iterable<Noted>): Promise<RecordedChange[]> => {
  const touched: TouchedRecord[] = [];
  for (const { record, recordId, before } of records) {
    const after = await record.read(tx, userId, recordId);
    touched.push({ recordType: record.recordType, recordId, before, after });
  }
  return historyLogic.worthRecording(touched);
};

const save = async (tx: Tx, { action, userId, noted }: Call): Promise<void> => {
  const records = noted.get(tx);
  if (!records) return;
  const changes = await changesOf(tx, userId, records.values());
  if (changes.length === 0) return;
  // Every transaction of a sequence shares the action: the first with something to record inserts it.
  await tx.insert(historyActions).values(historyAdapters.actionToDb(action, userId)).onConflictDoNothing();
  const rows = changes.map((change) => historyAdapters.changeToDb(change, action.id, userId));
  for (const batch of R.chunk(rows, CHANGES_PER_INSERT)) await tx.insert(historyChanges).values(batch);
};

export type Recording = {
  registry: (appliers: Record<DomainEntityTag, EntityApplier>) => Record<DomainEntityTag, EntityApplier>;
  runner: (inner: TransactionRunner<Tx>) => TransactionRunner<Tx>;
};

/** One engine call's history: the appliers note what they are about to write, and the runner saves what differs
 *  before it commits. A rolled-back attempt leaves nothing, because what was noted belongs to its transaction. */
export const recordingFor = (action: HistoryAction, userId: string): Recording => {
  const call: Call = { action, userId, noted: new WeakMap() };
  const note = noteOn(call);
  return {
    registry: (appliers) =>
      R.mapValues(appliers, (applier, tag) => noting(applier, RECORDED_ENTITIES[tag], userId, note)),
    runner: (inner) => ({
      runInTransaction: (work) =>
        inner.runInTransaction(async (tx) => {
          const result = await work(tx);
          await save(tx, call);
          return result;
        }),
    }),
  };
};
