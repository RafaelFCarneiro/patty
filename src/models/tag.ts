import { z } from 'zod';
import { ConfirmationValue, type Deletion } from './deletion.js';
import { Id } from './id.js';
import { withPersistenceMeta, type Persistable } from '@rfc0/effect-runner';
import type { DuplicateName } from './error.js';

export const TagSchema = z.object({
  id: Id.describe('Unique tag identifier'),
  name: z.string().min(1).describe('Tag display name'),
});
export type Tag = z.infer<typeof TagSchema>;

// Entity tag for this aggregate's `Persistable`s.
export const TAG_ENTITY_TAG = 'tag';

// `Tag` plus the optimistic-concurrency `version` token. Never sent over the wire.
export const TagEntitySchema = withPersistenceMeta(TagSchema);
export type TagEntity = z.infer<typeof TagEntitySchema>;

export type TagError = DuplicateName<'tag'>;

export const tagErrors = {
  duplicateName: (name: string): TagError => ({ code: 'duplicate_name', entity: 'tag', name }),
};

export type TagLinksResolution = { persistable: Persistable; tags: string[] };

/** What deleting a tag removes: the tag, and its association with each transaction that carries it. */
export const TagDeletionPreviewSchema = z.object({
  tag: z.string().describe('Tag name'),
  transactions: z.number().int().describe('Transactions that lose this tag'),
});
export type TagDeletionPreview = z.infer<typeof TagDeletionPreviewSchema>;

export const DeleteTagInputSchema = z.strictObject({
  id: z.string().min(1),
  confirmation: ConfirmationValue.optional(),
});
export type DeleteTagInput = z.infer<typeof DeleteTagInputSchema>;
export type TagDeletion = Deletion<TagDeletionPreview, { deleted: boolean }>;
