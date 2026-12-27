import type { z } from 'zod';
import { documentationContext } from '../../../src/diplomat/http/context.js';
import type { RouteDefinition } from '../../../src/diplomat/http/openapi.js';
import { buildRouteDefinitions } from '../../../src/diplomat/http/routes.js';
import { DELETE_PREVIEW_HINT, DeletePreviewStatus } from '../../../src/models/deletion.js';
import { ConflictErrorOut, NotFoundErrorOut, ValidationErrorOut } from '../../../src/wire/out/errors.js';

// What a dashboard sends to /api and reads back, checked against the API's own schemas: the route definitions
// (method, path, request and response schemas) the server mounts are the contract, so a test never restates it.

const ROUTES: RouteDefinition[] = buildRouteDefinitions(documentationContext('0.0.0-test'));

/** The routes the page tests share, as the route definitions spell them. */
export const PATH = {
  accounts: '/api/accounts',
  changes: '/api/changes',
  balances: '/api/accounts/balances',
  accountTx: '/api/accounts/transactions/:id',
  accountExpenses: '/api/accounts/expenses',
  accountIncome: '/api/accounts/income',
  transfers: '/api/transfers',
  categoryByName: '/api/categories/:name',
  subCategories: '/api/sub-categories',
  subCategoryByName: '/api/sub-categories/:name',
  bills: '/api/bills',
  pay: '/api/bills/pay',
  revert: '/api/bills/revert',
  categories: '/api/categories',
  cards: '/api/credit-cards',
  cardByName: '/api/credit-cards/:name',
  purchases: '/api/credit-cards/purchases',
  cardTx: '/api/credit-cards/transactions/:id',
  dashboards: '/api/dashboards',
  dashboardByName: '/api/dashboards/:name',
  tags: '/api/tags',
  tagById: '/api/tags/:id',
  budgetStatus: '/api/budgets/status',
  transactions: '/api/transactions',
  confirm: '/api/transactions/:id/confirm',
} as const;

export type Init = { method?: string; body?: string; headers?: Record<string, string> };
export type Sent = { method: string; url: string; body?: unknown };

export const STATUS = {
  ok: 200,
  created: 201,
  notFound: 404,
  conflict: 409,
  unprocessable: 422,
  preconditionRequired: 428,
} as const;

/** The value a previewed delete hands out in these tests, and the one its confirming call must send back. */
export const TEST_CONFIRMATION = 'test-confirmation';

/** A bare fetch that answers every request with the 428 preview of `wouldDelete`: the first step of any delete. */
export const previewingFetch = (wouldDelete: unknown) => () =>
  Promise.resolve({
    ok: false,
    status: STATUS.preconditionRequired,
    json: () => Promise.resolve({ wouldDelete, confirmation: TEST_CONFIRMATION }),
  });
const JSON_CONTENT = 'application/json';
const ARRAY_STEP = '[]';
const ARRAY_INDEX = /^\d+$/;
const ROUTE_PARAM = /:[A-Za-z]+/g;

// A schema is zod's own object: its `def` says what it wraps, which is all the walks below need.
type Schema = z.ZodType;
type Def = { type: string; innerType?: Schema; element?: Schema; options?: Schema[]; in?: Schema; valueType?: Schema };
type ObjectSchema = Schema & { shape: Record<string, Schema>; strict?: () => Schema };

const defOf = (schema: Schema): Def => (schema as unknown as { def: Def }).def;

const UNWRAPPED = new Set(['optional', 'nullable', 'default', 'readonly', 'nonoptional', 'prefault']);

const unwrap = (schema: Schema): Schema => {
  const def = defOf(schema);
  if (UNWRAPPED.has(def.type) && def.innerType) return unwrap(def.innerType);
  if (def.type === 'pipe' && def.in) return unwrap(def.in);
  return schema;
};

/** The schemas reached by one step (a field name, or `[]` for an array's element); none when there is no such step. */
const stepInto = (schema: Schema, step: string): Schema[] => {
  const inner = unwrap(schema);
  const def = defOf(inner);
  if (def.type === 'union' && def.options) return def.options.flatMap((option) => stepInto(option, step));
  if (def.type === 'array' && def.element) return step === ARRAY_STEP ? [def.element] : [];
  if (def.type === 'record' && def.valueType) return [def.valueType];
  if (def.type === 'unknown' || def.type === 'any') return [inner];
  const shape = (inner as ObjectSchema).shape as Record<string, Schema> | undefined;
  return shape && Object.hasOwn(shape, step) ? [shape[step] as Schema] : [];
};

const hasPath = (schema: Schema, steps: string[]): boolean =>
  steps.length === 0 || stepInto(schema, steps[0] as string).some((next) => hasPath(next, steps.slice(1)));

const routeKey = (route: Pick<RouteDefinition, 'method' | 'path'>) => `${route.method.toUpperCase()} ${route.path}`;

const matcherOf = (path: string) => new RegExp(`^${path.replace(ROUTE_PARAM, '([^/]+)')}$`);

const splitUrl = (url: string) => {
  const [path = '', query = ''] = url.split('?');
  return { path, query };
};

/** The route the API mounts for this request; `undefined` when the page calls something the API does not have. */
const routeFor = (method: string, url: string): RouteDefinition | undefined => {
  const { path } = splitUrl(url);
  const wanted = method.toLowerCase();
  const exact = ROUTES.find((route) => route.method === wanted && route.path === path);
  return exact ?? ROUTES.filter((route) => route.method === wanted).find((route) => matcherOf(route.path).test(path));
};

/** A route by its definition's own method and path, e.g. `route('post', '/api/tags')`. */
const route = (method: string, path: string): RouteDefinition => {
  const found = ROUTES.find((candidate) => candidate.method === method.toLowerCase() && candidate.path === path);
  if (!found) throw new Error(`the API has no route ${method.toUpperCase()} ${path}`);
  return found;
};

type RequestSchemas = { body?: { content?: Record<string, { schema: Schema }> }; params?: Schema; query?: Schema };

const schemasOf = (definition: RouteDefinition) => (definition.request ?? {}) as RequestSchemas;

const strict = (schema: Schema): Schema => {
  const { strict: strictly } = schema as ObjectSchema;
  return typeof strictly === 'function' ? strictly.call(schema) : schema;
};

const issuesOf = (what: string, schema: Schema, value: unknown): string[] => {
  const parsed = strict(schema).safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((issue) => `${what}: ${issue.path.join('.')} ${issue.message}`);
};

const paramsOf = (definition: RouteDefinition, path: string): Record<string, string> => {
  const names = [...definition.path.matchAll(ROUTE_PARAM)].map((name) => name[0].slice(1));
  const values = matcherOf(definition.path).exec(path)?.slice(1) ?? [];
  return Object.fromEntries(names.map((name, index) => [name, decodeURIComponent(values[index] as string)]));
};

/**
 * Every way a request the page sent differs from what the route takes: a route the API lacks, a path parameter, a
 * query string or a body its schemas refuse (an unknown field and a missing required one included).
 */
export const requestIssues = (sent: Sent): string[] => {
  const label = `${sent.method} ${sent.url}`;
  const definition = routeFor(sent.method, sent.url);
  if (!definition) return [`${label}: the API has no such route`];
  const { path, query } = splitUrl(sent.url);
  const { body, params, query: querySchema } = schemasOf(definition);
  const bodySchema = body?.content?.[JSON_CONTENT]?.schema;
  const queryValues = Object.fromEntries(new URLSearchParams(query));
  const queryIssues = querySchema
    ? issuesOf(`${label} query`, querySchema, queryValues)
    : Object.keys(queryValues).map((name) => `${label} query: the route takes no ${name}`);
  const bodyIssues = bodySchema
    ? issuesOf(`${label} body`, bodySchema, sent.body ?? {})
    : sent.body === undefined
      ? []
      : [`${label} body: the route takes none`];
  const paramIssues = params ? issuesOf(`${label} params`, params, paramsOf(definition, path)) : [];
  return [...queryIssues, ...bodyIssues, ...paramIssues];
};

const declaredResponse = (definition: RouteDefinition, status: number): Schema | undefined => {
  const response = (definition.responses as Record<number, { content?: Record<string, { schema: Schema }> }>)[status];
  return response?.content?.[JSON_CONTENT]?.schema;
};

const responseSchemaOf = (definition: RouteDefinition, status: number): Schema => {
  const schema = declaredResponse(definition, status);
  if (!schema) throw new Error(`${routeKey(definition)} declares no ${status} response`);
  return schema;
};

// The 404, 409 and 422 replies the tests give are the error buckets of wire/out/errors.ts, whichever route sends them;
// api-contract.test.ts holds every route's declared schema for those statuses to be the bucket itself.
const ERROR_BUCKETS: Record<number, Schema> = {
  [STATUS.notFound]: NotFoundErrorOut,
  [STATUS.conflict]: ConflictErrorOut,
  [STATUS.unprocessable]: ValidationErrorOut,
};

const bucketOf = (status: number): Schema => {
  const bucket = ERROR_BUCKETS[status];
  if (!bucket) throw new Error(`no error schema for status ${status}`);
  return bucket;
};

/** The body of an error reply, parsed by the error schema of its status: `{ error }` as the API sends it. */
export const parsedError = (status: number, error: unknown): unknown => bucketOf(status).parse({ error });

/** The shapes a union can take, its nested unions flattened. */
const alternatives = (schema: Schema): Schema[] => {
  const inner = unwrap(schema);
  const { type, options } = defOf(inner);
  return type === 'union' && options ? options.flatMap(alternatives) : [inner];
};

/** The shapes of an error body's `error` that parse it: what a page may read from that very reply. */
const shapesOf = (schema: Schema, body: unknown): Schema[] =>
  stepInto(schema, 'error')
    .flatMap(alternatives)
    .filter((shape) => shape.safeParse((body as { error: unknown }).error).success);

type Answer =
  | { kind: 'ok'; status: number; produce: (url: string) => unknown; schema: Schema }
  | { kind: 'refused'; status: number; body: unknown; shapes: Schema[] };

const mayRead = (answer: Answer, steps: string[]): boolean =>
  answer.kind === 'ok'
    ? hasPath(answer.schema, steps)
    : steps[0] === 'error' && answer.shapes.some((shape) => hasPath(shape, steps.slice(1)));

const IGNORED_KEYS = new Set(['then', 'toJSON']);
const isMember = (target: object, key: string) =>
  IGNORED_KEYS.has(key) ||
  (Array.isArray(target) && key in Array.prototype) ||
  (!Array.isArray(target) && key in Object.prototype);

// A value that remembers which of its fields were read, as the path of the field in the response.
const tracked = (value: unknown, steps: string[], onRead: (steps: string[]) => void): unknown => {
  if (value === null || typeof value !== 'object') return value;
  return new Proxy(value, {
    get(target, key, receiver) {
      if (typeof key === 'symbol' || isMember(target, key)) return Reflect.get(target, key, receiver);
      const step = Array.isArray(target) && ARRAY_INDEX.test(key) ? ARRAY_STEP : key;
      const next = [...steps, step];
      onRead(next);
      return tracked(Reflect.get(target, key, receiver), next, onRead);
    },
  });
};

const jsonReply = (status: number, body: unknown) =>
  Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

type Contract = {
  /** The page's fetch: records every request and answers what `serve` / `refuse` gave its route. */
  fetch: (url: string, init?: Init) => Promise<unknown>;
  /**
   * Answers the route with a parsed example of its output schema (an example the schema refuses throws). A function
   * is asked for the example of each request by its URL, e.g. to hand out the pages of a cursor walk.
   */
  serve: (method: string, path: string, example: unknown, status?: number) => Contract;
  /**
   * Answers the route with an error reply whose body is parsed by the error bucket of that status.
   */
  refuse: (method: string, path: string, status: number, error: unknown) => Contract;
  /**
   * Makes the route a two-step delete: a request without `confirmation` in its body answers the 428 preview of
   * `wouldDelete` (parsed by the route's own 428 schema); one with it gets what `serve` / `refuse` gave the route.
   */
  previewFirst: (method: string, path: string, wouldDelete: unknown) => Contract;
  sent: Sent[];
  writes: Sent[];
  /**
   * Requests that differ from their route's schemas, requests nothing answers, and fields read that the schema of the
   * reply lacks (for an error reply, that no shape its body parses as has).
   */
  violations: () => string[];
};

export const contract = (): Contract => {
  const answers = new Map<string, Answer>();
  const previews = new Map<string, Answer>();
  const sent: Sent[] = [];
  const unanswered: string[] = [];
  // Judged when the page reads, against the answer of the reply the field came from: a later answer changes neither.
  const unreadable = new Set<string>();
  const self: Contract = {
    sent,
    get writes() {
      return sent.filter((request) => request.method !== 'GET');
    },
    serve(method, path, example, status = STATUS.ok) {
      const definition = route(method, path);
      const schema = responseSchemaOf(definition, status);
      const produce = typeof example === 'function' ? (example as (url: string) => unknown) : () => example;
      if (typeof example !== 'function') schema.parse(example);
      answers.set(routeKey(definition), { kind: 'ok', status, produce, schema });
      return self;
    },
    refuse(method, path, status, error) {
      const definition = route(method, path);
      const schema = bucketOf(status);
      const body = schema.parse({ error });
      answers.set(routeKey(definition), { kind: 'refused', status, body, shapes: shapesOf(schema, body) });
      return self;
    },
    previewFirst(method, path, wouldDelete) {
      const definition = route(method, path);
      const status = STATUS.preconditionRequired;
      const schema = responseSchemaOf(definition, status);
      const preview = {
        status: DeletePreviewStatus.enum.needs_confirmation,
        deleted: false,
        dryRun: true,
        wouldDelete,
        confirmation: TEST_CONFIRMATION,
        expiresAt: '2026-06-01T00:05:00.000Z',
        hint: DELETE_PREVIEW_HINT,
      };
      schema.parse(preview);
      previews.set(routeKey(definition), { kind: 'ok', status, produce: () => preview, schema });
      return self;
    },
    fetch(url, init) {
      const method = init?.method ?? 'GET';
      const body = init?.body === undefined ? undefined : JSON.parse(init.body);
      sent.push({ method, url, body });
      const definition = routeFor(method, url);
      const isConfirmed = (body as { confirmation?: unknown } | undefined)?.confirmation !== undefined;
      const preview = definition && !isConfirmed ? previews.get(routeKey(definition)) : undefined;
      const answer = preview ?? (definition ? answers.get(routeKey(definition)) : undefined);
      if (!definition || !answer) {
        if (definition) unanswered.push(`${method} ${url}: no answer was given for this route`);
        return Promise.reject(new Error(`nothing answers ${method} ${url}`));
      }
      const parsed = answer.kind === 'ok' ? answer.schema.parse(answer.produce(url)) : answer.body;
      const judge = (steps: string[]) => {
        if (!mayRead(answer, steps)) {
          unreadable.add(
            `${routeKey(definition)} ${answer.status}: the page reads ${steps.join('.')}, which the API never sends`,
          );
        }
      };
      return jsonReply(answer.status, tracked(parsed, [], judge));
    },
    violations() {
      return [...sent.flatMap(requestIssues), ...unanswered, ...unreadable];
    },
  };
  return self;
};
