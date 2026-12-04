import type { z } from 'zod';
import type { RouteDefinition } from '../../../src/diplomat/http/openapi.js';
import { accountRoutes } from '../../../src/diplomat/http/routes/account.js';
import { aggregateRoutes } from '../../../src/diplomat/http/routes/aggregate.js';
import { budgetRoutes } from '../../../src/diplomat/http/routes/budget.js';
import { categoryRoutes } from '../../../src/diplomat/http/routes/category.js';
import { creditCardRoutes } from '../../../src/diplomat/http/routes/credit-card.js';
import { currencyRoutes } from '../../../src/diplomat/http/routes/currency.js';
import { currencyRateRoutes } from '../../../src/diplomat/http/routes/currency-rates.js';
import { dashboardRoutes } from '../../../src/diplomat/http/routes/dashboard.js';
import { recurringRoutes } from '../../../src/diplomat/http/routes/recurring.js';
import { settingsRoutes } from '../../../src/diplomat/http/routes/settings.js';
import { summaryRoutes } from '../../../src/diplomat/http/routes/summary.js';
import { tagRoutes } from '../../../src/diplomat/http/routes/tag.js';
import { transactionRoutes } from '../../../src/diplomat/http/routes/transaction.js';
import { transferRoutes } from '../../../src/diplomat/http/routes/transfer.js';
import { ConflictErrorOut, NotFoundErrorOut, ValidationErrorOut } from '../../../src/wire/out/errors.js';

// What a dashboard sends to /api and reads back, checked against the API's own schemas: the route definitions
// (method, path, request and response schemas) the server mounts are the contract, so a test never restates it.

const ROUTES: RouteDefinition[] = [
  ...accountRoutes,
  ...aggregateRoutes,
  ...budgetRoutes,
  ...categoryRoutes,
  ...creditCardRoutes,
  ...currencyRoutes,
  ...currencyRateRoutes,
  ...dashboardRoutes,
  ...recurringRoutes,
  ...settingsRoutes,
  ...summaryRoutes,
  ...tagRoutes,
  ...transactionRoutes,
  ...transferRoutes,
];

export type Init = { method?: string; body?: string; headers?: Record<string, string> };
export type Sent = { method: string; url: string; body?: unknown };

const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;
const JSON_CONTENT = 'application/json';
const ARRAY_STEP = '[]';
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

/** The schema reached by one step (a field name, or `[]` for an array's element); null when there is no such step. */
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
export const routeFor = (method: string, url: string): RouteDefinition | undefined => {
  const { path } = splitUrl(url);
  const wanted = method.toLowerCase();
  const exact = ROUTES.find((route) => route.method === wanted && route.path === path);
  return exact ?? ROUTES.filter((route) => route.method === wanted).find((route) => matcherOf(route.path).test(path));
};

/** A route by its definition's own method and path, e.g. `route('post', '/api/tags')`. */
export const route = (method: string, path: string): RouteDefinition => {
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

const responseSchemaOf = (definition: RouteDefinition, status: number): Schema => {
  const response = (definition.responses as Record<number, { content?: Record<string, { schema: Schema }> }>)[status];
  const schema = response?.content?.[JSON_CONTENT]?.schema;
  if (!schema) throw new Error(`${routeKey(definition)} declares no ${status} response`);
  return schema;
};

/** A response as the route's output schema parses it: an example that is not one of the API's shapes throws. */
export const parsedResponse = (method: string, path: string, status: number, example: unknown): unknown =>
  responseSchemaOf(route(method, path), status).parse(example);

// Every error the API replies with is one of these three buckets by status (wire/out/errors.ts), whichever route
// declares it; a route that declares the status itself is held to its own schema.
const ERROR_BUCKETS: Record<number, Schema> = {
  [HTTP_NOT_FOUND]: NotFoundErrorOut,
  [HTTP_CONFLICT]: ConflictErrorOut,
  [HTTP_UNPROCESSABLE]: ValidationErrorOut,
};

/** The body of an error reply, parsed by the error schema of its status: `{ error }` as the API sends it. */
export const parsedError = (status: number, error: unknown): unknown => {
  const bucket = ERROR_BUCKETS[status];
  if (!bucket) throw new Error(`no error schema for status ${status}`);
  return bucket.parse({ error });
};

// A value that remembers which of its fields were read, as the path of the field in the response.
const IGNORED_KEYS = new Set(['then', 'toJSON', 'constructor', 'length', 'hasOwnProperty']);
const isMember = (target: object, key: string) =>
  IGNORED_KEYS.has(key) ||
  (Array.isArray(target) && key in Array.prototype) ||
  (!Array.isArray(target) && key in Object.prototype);

const tracked = (value: unknown, steps: string[], onRead: (steps: string[]) => void): unknown => {
  if (value === null || typeof value !== 'object') return value;
  return new Proxy(value, {
    get(target, key, receiver) {
      if (typeof key === 'symbol' || isMember(target, key)) return Reflect.get(target, key, receiver);
      const step = Array.isArray(target) ? ARRAY_STEP : key;
      const next = [...steps, step];
      onRead(next);
      return tracked(Reflect.get(target, key, receiver), next, onRead);
    },
  });
};

type Answer =
  | { kind: 'ok'; status: number; produce: (url: string) => unknown; schema: Schema }
  | { kind: 'refused'; status: number; body: unknown }
  | { kind: 'offline' };

const jsonReply = (status: number, body: () => Promise<unknown>) =>
  Promise.resolve({ ok: status < 400, status, json: body });

export type Contract = {
  /** The page's fetch: records every request and answers what `serve` / `refuse` gave its route. */
  fetch: (url: string, init?: Init) => Promise<unknown>;
  /**
   * Answers the route with a parsed example of its output schema (an example the schema refuses throws). A function
   * is asked for the example of each request by its URL, e.g. to hand out the pages of a cursor walk.
   */
  serve: (method: string, path: string, example: unknown, status?: number) => Contract;
  /** Answers the route with an error reply whose body is parsed by the API's error schema of that status. */
  refuse: (method: string, path: string, status: number, error: unknown) => Contract;
  /** Answers the route with a reply whose body is not JSON. */
  refuseWithoutBody: (method: string, path: string, status: number) => Contract;
  /** Answers the route with a network failure. */
  fail: (method: string, path: string) => Contract;
  sent: Sent[];
  writes: Sent[];
  /** Requests that differ from their route's schemas, and fields read that its response schema lacks. */
  violations: () => string[];
};

export const contract = (): Contract => {
  const answers = new Map<string, Answer>();
  const sent: Sent[] = [];
  const reads = new Map<string, Set<string>>();
  const self: Contract = {
    sent,
    get writes() {
      return sent.filter((request) => request.method !== 'GET');
    },
    serve(method, path, example, status = HTTP_OK) {
      const definition = route(method, path);
      const schema = responseSchemaOf(definition, status);
      const produce = typeof example === 'function' ? (example as (url: string) => unknown) : () => example;
      if (typeof example !== 'function') schema.parse(example);
      answers.set(routeKey(definition), { kind: 'ok', status, produce, schema });
      return self;
    },
    refuse(method, path, status, error) {
      answers.set(routeKey(route(method, path)), { kind: 'refused', status, body: parsedError(status, error) });
      return self;
    },
    refuseWithoutBody(method, path, status) {
      answers.set(routeKey(route(method, path)), { kind: 'refused', status, body: undefined });
      return self;
    },
    fail(method, path) {
      answers.set(routeKey(route(method, path)), { kind: 'offline' });
      return self;
    },
    fetch(url, init) {
      const method = init?.method ?? 'GET';
      sent.push({ method, url, body: init?.body === undefined ? undefined : JSON.parse(init.body) });
      const definition = routeFor(method, url);
      const answer = definition ? answers.get(routeKey(definition)) : undefined;
      if (!definition || !answer) return Promise.reject(new Error(`nothing answers ${method} ${url}`));
      if (answer.kind === 'offline') return Promise.reject(new Error('offline'));
      const key = routeKey(definition);
      const reading = reads.get(key) ?? new Set<string>();
      reads.set(key, reading);
      const parsed = answer.kind === 'ok' ? answer.schema.parse(answer.produce(url)) : answer.body;
      const body = () =>
        parsed === undefined
          ? Promise.reject(new Error('not json'))
          : Promise.resolve(tracked(parsed, [], (steps) => reading.add(steps.join('/'))));
      return jsonReply(answer.status, body);
    },
    violations() {
      const requests = sent.flatMap(requestIssues);
      const fields = [...answers.entries()].flatMap(([key, answer]) =>
        answer.kind === 'offline'
          ? []
          : [...(reads.get(key) ?? [])]
              .map((path) => path.split('/'))
              .filter((steps) => !hasPath(answer.kind === 'ok' ? answer.schema : errorSchema(answer.status), steps))
              .map((steps) => `${key} ${answer.status}: the page reads ${steps.join('.')}, which the API never sends`),
      );
      return [...requests, ...fields];
    },
  };
  return self;
};

const errorSchema = (status: number): Schema => ERROR_BUCKETS[status] as Schema;

/** The fields of one schema that a page may read at a path, for a test that names what a page uses. */
export const hasField = (method: string, path: string, status: number, steps: string[]): boolean =>
  hasPath(responseSchemaOf(route(method, path), status), steps);

export const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
