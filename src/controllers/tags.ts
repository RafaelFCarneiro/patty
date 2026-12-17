import { ok, safeTry, type ResultAsync } from 'neverthrow';
import type { AppError } from '../common/errors.js';
import { guard } from '../common/result.js';
import * as persistence from '../logic/persistence.js';
import type { FlowOutcome } from '@rfc0/effect-runner';
import { DeleteTarget } from '../models/deletion.js';
import { tagErrors, TAG_ENTITY_TAG, type Tag, type TagDeletionPreview } from '../models/tag.js';
import { previewOrDelete, removalOf, type Deletion } from './deletion.js';
import type { Deps } from './deps.js';

export const listTags = (deps: Deps): Promise<Tag[]> => deps.tags.list();

const assertTagNameAvailable = async (deps: Deps, name: string): Promise<boolean> =>
  !(await deps.tags.findByName(name));

export const createTag = (deps: Deps, name: string): ResultAsync<FlowOutcome<Tag>, AppError> =>
  safeTry(async function* () {
    yield* guard(await assertTagNameAvailable(deps, name), tagErrors.duplicateName(name));
    const tag: Tag = { id: deps.newId(), name };
    const persist = [persistence.insert({ entity: TAG_ENTITY_TAG, model: tag })];
    return ok({ persist, response: tag });
  });

export type DeleteTagInput = { id: string; confirmation?: string };
export type TagDeletion = Deletion<TagDeletionPreview, { deleted: boolean }>;

export const deleteTag = (deps: Deps, input: DeleteTagInput): ResultAsync<FlowOutcome<TagDeletion>, AppError> =>
  safeTry(async function* () {
    const tag = await deps.tags.findById(input.id);
    if (!tag) return ok({ persist: [], response: { deleted: false } });

    const wouldDelete = { tag: tag.name, transactions: await deps.tags.countLinks(tag.id) };
    const deletion = yield* previewOrDelete(deps, {
      subject: { target: DeleteTarget.enum.tag, id: tag.id, version: tag.version },
      entity: TAG_ENTITY_TAG,
      confirmation: input.confirmation,
      wouldDelete,
      remove: () =>
        removalOf({
          persist: [persistence.remove({ entity: TAG_ENTITY_TAG, id: tag.id, version: tag.version })],
          response: { deleted: true },
        }),
    });
    return ok(deletion);
  });
