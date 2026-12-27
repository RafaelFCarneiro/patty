import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Result } from 'neverthrow';
import * as R from 'remeda';
import type { z } from 'zod';
import { httpStatus, STATUS, type AppError } from '../../common/errors.js';
import { AssetParamSchema, AssetPriceParamSchema } from '../../wire/in/assets.js';
import { IdParamSchema, NameOrIdParamSchema, NameParamSchema } from '../../wire/in/common.js';
import { SubCategoryParamSchema } from '../../wire/in/categories.js';
import { DeleteConfirmationBodySchema } from '../../wire/in/deletion.js';
import { isDeletePreview } from '../../models/deletion.js';
import { ConflictErrorOut, NotFoundErrorOut, ValidationErrorOut } from '../../wire/out/errors.js';
import { okResponse } from './openapi.js';
import { withRouteHint } from './remedy.js';

/** Shared HTTP response helpers (ADR-025) — one implementation for every route module. */

/** The one error reply shape: the error's HTTP status and `{ error }`. */
export const replyError = (reply: FastifyReply, error: AppError) =>
  reply.status(httpStatus(error)).send({ error: withRouteHint(error) });

export const send = <T>(reply: FastifyReply, result: Result<T, AppError>, okStatus = 200) =>
  result.match(
    (value) => reply.status(okStatus).send(value),
    (e) => replyError(reply, e),
  );

/** The one 422 reply shape: `{ error: { code: 'validation', issues } }`. */
export const unprocessable = (reply: FastifyReply, issues: string[]) =>
  reply.status(422).send({ error: { code: 'validation', issues } });

export const parse = <S extends z.ZodType>(schema: S, body: unknown, reply: FastifyReply): z.output<S> | null => {
  const r = schema.safeParse(body);
  if (!r.success) {
    unprocessable(
      reply,
      r.error.issues.map((i) => i.message),
    );
    return null;
  }
  return r.data as z.output<S>;
};

/** Decodes a JSON body as a closed object: an unknown field is a 422 issue that names it, never dropped. */
export const parseBody = <Shape extends z.ZodRawShape>(
  schema: z.ZodObject<Shape>,
  body: unknown,
  reply: FastifyReply,
) => parse(schema.strict(), body, reply);

type PathParamKey = 'name' | 'id' | 'asset' | 'asOf';

const unrecognizedKeyIssue = (key: string) => `Unrecognized key: "${key}"`;

/**
 * `parseBody` for a route whose path names the entity: the path parameter fills `key`, and a body that sends `key`
 * itself is refused like any unknown field instead of being overwritten by the path.
 */
export const parseBodyWithParam = <Shape extends z.ZodRawShape>(
  schema: z.ZodObject<Shape>,
  param: { key: PathParamKey; value: string },
  body: unknown,
  reply: FastifyReply,
) => {
  const sent = body ?? {};
  if (!R.isPlainObject(sent)) return parseBody(schema, sent, reply);
  if (Object.hasOwn(sent, param.key)) {
    unprocessable(reply, [unrecognizedKeyIssue(param.key)]);
    return null;
  }
  return parseBody(schema, { ...sent, [param.key]: param.value }, reply);
};

// Some handlers report one fixed message on a failed safeParse rather than `parse`'s per-field zod issues, since a
// query string (or an optional body) is already loosely typed at that point.
const INVALID_QUERY_ISSUE = 'invalid query';
export const invalidQueryResponse = (reply: FastifyReply, issue = INVALID_QUERY_ISSUE) => unprocessable(reply, [issue]);

/** `parse`, but a failure answers with one fixed `issue` instead of the per-field zod messages. */
export const parseOrIssue = <S extends z.ZodType>(
  schema: S,
  input: unknown,
  reply: FastifyReply,
  issue: string,
): z.output<S> | null => {
  const r = schema.safeParse(input);
  if (!r.success) {
    invalidQueryResponse(reply, issue);
    return null;
  }
  return r.data as z.output<S>;
};

/** 201 when the write created something, 200 on an idempotent replay. */
export const sendUpsert = <T extends { created: boolean }>(reply: FastifyReply, result: Result<T, AppError>) =>
  result.match(
    (value) => reply.status(value.created ? 201 : 200).send(value),
    (e) => replyError(reply, e),
  );

export const pathParam = (req: FastifyRequest, key: PathParamKey): string =>
  (req.params as Record<typeof key, string>)[key];

/** A delete's answer: the preview is a 428, so a client that expected a plain delete fails loudly, never silently. */
export const sendDeletion = <T>(reply: FastifyReply, result: Result<T, AppError>) =>
  result.match(
    (value) => reply.status(isDeletePreview(value) ? STATUS.preconditionRequired : 200).send(value),
    (e) => replyError(reply, e),
  );

/** A delete route's optional body; `undefined` once a 422 was sent for a body that is not one. */
export const parseConfirmation = (req: FastifyRequest, reply: FastifyReply): { confirmation?: string } | undefined =>
  parseBody(DeleteConfirmationBodySchema, req.body ?? {}, reply) ?? undefined;

// OpenAPI response-config shorthands, reused across route modules — composed here (not in
// openapi.ts) because they're built from wire/out/errors.js schemas, and openapi.ts stays
// domain/wire-agnostic (routing + doc-generation mechanics only).
export const validation422 = okResponse('Validation error', ValidationErrorOut);
export const notFound404 = okResponse('Not found', NotFoundErrorOut);
export const conflict409 = okResponse('Conflict', ConflictErrorOut);
export const withPreviewSummary = (summary: string): string => `${summary}; without a confirmation, a 428 preview`;
export const previewResponse = <S extends z.ZodType>(preview: S) =>
  okResponse('Nothing deleted: the preview, and the confirmation that deletes exactly it', preview);
export const nameParam = NameParamSchema;
export const nameOrIdParam = NameOrIdParamSchema;
export const subCategoryParam = SubCategoryParamSchema;
export const idParam = IdParamSchema;
export const assetParam = AssetParamSchema;
export const assetPriceParam = AssetPriceParamSchema;
export const confirmationBody = DeleteConfirmationBodySchema;

// Shared by /ui/:name (routes/dashboard.ts) and /api/openapi.json (routes.ts) — both must never
// be masked by a stale browser copy.
export const CACHE_CONTROL_NO_CACHE = 'no-cache';
