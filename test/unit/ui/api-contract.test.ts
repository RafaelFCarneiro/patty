import { describe, expect, it } from 'vitest';
import { TAG } from './api-examples.js';
import { documentationContext } from '../../../src/diplomat/http/context.js';
import { buildRouteDefinitions } from '../../../src/diplomat/http/routes.js';
import { ConflictErrorOut, NotFoundErrorOut, ValidationErrorOut } from '../../../src/wire/out/errors.js';
import { conflict, validation } from '../../../src/models/error.js';
import { tagErrors } from '../../../src/models/tag.js';
import { contract, PATH, parsedError, requestIssues, STATUS } from './api-contract.js';

describe('api-contract: what a request is held to', () => {
  it('accepts a request its route takes, a body-less one included', () => {
    expect(requestIssues({ method: 'POST', url: '/api/tags', body: { name: 'work' } })).toEqual([]);
    expect(requestIssues({ method: 'DELETE', url: '/api/tags/tag-1' })).toEqual([]);
    expect(requestIssues({ method: 'POST', url: '/api/transactions/tx-1/confirm' })).toEqual([]);
  });

  it('names a route the API does not have', () => {
    expect(requestIssues({ method: 'GET', url: '/api/nothing' })).toEqual([
      'GET /api/nothing: the API has no such route',
    ]);
  });

  it('refuses a field the route does not take, and a required one that is missing', () => {
    expect(requestIssues({ method: 'POST', url: '/api/tags', body: { name: 'a', extra: 1 } })).toHaveLength(1);
    expect(requestIssues({ method: 'POST', url: '/api/tags', body: {} })).toHaveLength(1);
  });

  it('refuses an empty string where the schema forbids it', () => {
    expect(requestIssues({ method: 'POST', url: '/api/tags', body: { name: '' } })).toHaveLength(1);
  });

  it('refuses a query the route does not take, and one its schema refuses', () => {
    expect(requestIssues({ method: 'GET', url: '/api/tags?sort=name' })).toHaveLength(1);
    expect(requestIssues({ method: 'GET', url: '/api/budgets/status?month=13&year=2026' })).toHaveLength(1);
    expect(requestIssues({ method: 'GET', url: '/api/budgets/status?month=7&year=2026' })).toEqual([]);
  });

  it('knows every route the server mounts, the system and investment ones included', () => {
    expect(requestIssues({ method: 'GET', url: '/api/status' })).toEqual([]);
    expect(requestIssues({ method: 'GET', url: '/api/portfolio' })).toEqual([]);
  });

  it('knows the trade and dividend routes, and holds their bodies to the tools’ own input schemas', () => {
    const trade = { account: 'Broker', asset: 'NU', quantity: 2, price: 10, date: '2026-03-01' };
    expect(requestIssues({ method: 'POST', url: '/api/investment-events/buy', body: trade })).toEqual([]);
    expect(requestIssues({ method: 'POST', url: '/api/investment-events/sell', body: trade })).toEqual([]);
    expect(
      requestIssues({ method: 'POST', url: '/api/investment-events/buy', body: { ...trade, price: -1 } }),
    ).toHaveLength(1);
    const split = { account: 'Broker', asset: 'NU', ratioFrom: 1, ratioTo: 2, date: '2026-03-01' };
    expect(requestIssues({ method: 'POST', url: '/api/investment-events/split', body: split })).toEqual([]);
    expect(
      requestIssues({ method: 'POST', url: '/api/investment-events/split', body: { ...split, ratioTo: 1.5 } }),
    ).toHaveLength(1);
    const dividend = { cashAccount: 'Cash', asset: 'NU', amount: 3, date: '2026-03-01' };
    expect(requestIssues({ method: 'POST', url: '/api/dividends', body: dividend })).toEqual([]);
    expect(requestIssues({ method: 'POST', url: '/api/dividends', body: { ...dividend, amount: 0 } })).toHaveLength(1);
  });

  it('refuses a body on a route that takes none', () => {
    expect(requestIssues({ method: 'DELETE', url: '/api/tags/tag-1', body: { a: 1 } })).toHaveLength(1);
  });
});

describe('api-contract: what a response is held to', () => {
  const read = async (answer: (api: ReturnType<typeof contract>) => unknown, use: (body: any) => void) => {
    const api = contract();
    answer(api);
    const res = (await api.fetch('/api/tags')) as { json: () => Promise<unknown> };
    use(await res.json());
    return api.violations();
  };

  it('accepts reading the fields the schema has, and the array methods', async () => {
    const violations = await read(
      (api) => api.serve('GET', '/api/tags', [TAG]),
      (tags) => tags.map((tag: { id: string; name: string }) => `${tag.id}${tag.name}`),
    );
    expect(violations).toEqual([]);
  });

  it('reports a field read on an array reply, and allows reading its elements', async () => {
    const onArray = await read(
      (api) => api.serve('GET', '/api/tags', [TAG]),
      (tags) => [tags.items, tags.total],
    );
    expect(onArray).toEqual([
      'GET /api/tags 200: the page reads items, which the API never sends',
      'GET /api/tags 200: the page reads total, which the API never sends',
    ]);
    const onElement = await read(
      (api) => api.serve('GET', '/api/tags', [TAG]),
      (tags) => tags[0].name,
    );
    expect(onElement).toEqual([]);
  });

  it('reports a length read on an object, and allows one on an array', async () => {
    const onObject = await read(
      (api) => api.serve('GET', '/api/tags', [TAG]),
      (tags) => tags[0].length,
    );
    expect(onObject).toEqual(['GET /api/tags 200: the page reads [].length, which the API never sends']);
    const onArray = await read(
      (api) => api.serve('GET', '/api/tags', [TAG]),
      (tags) => tags.length,
    );
    expect(onArray).toEqual([]);
  });

  it('keeps a bad read when the route is answered again afterwards', async () => {
    const api = contract().serve('GET', '/api/tags', [TAG]);
    const res = (await api.fetch('/api/tags')) as { json: () => Promise<any> };
    (await res.json())[0].color;
    api.serve('GET', '/api/tags', [TAG]);
    expect(api.violations()).toEqual(['GET /api/tags 200: the page reads [].color, which the API never sends']);
  });

  it('judges a read against the reply it came from, not the answer the route has by then', async () => {
    const api = contract().serve('GET', '/api/tags', [TAG]);
    const res = (await api.fetch('/api/tags')) as { json: () => Promise<any> };
    const tags = await res.json();
    api.refuse('GET', '/api/tags', STATUS.conflict, conflict);
    tags[0].name;
    expect(api.violations()).toEqual([]);
    tags.error;
    expect(api.violations()).toEqual(['GET /api/tags 200: the page reads error, which the API never sends']);
  });

  it('names a field the page reads that the schema lacks', async () => {
    const violations = await read(
      (api) => api.serve('GET', '/api/tags', [TAG]),
      (tags) => tags[0].color,
    );
    expect(violations).toEqual(['GET /api/tags 200: the page reads [].color, which the API never sends']);
  });

  it('refuses an example that is not a shape of the API', () => {
    expect(() => contract().serve('GET', '/api/tags', [{ id: '', name: 1 }])).toThrow();
  });

  it('holds an error reply to the error schema of its status', async () => {
    const api = contract().refuse('POST', PATH.tags, STATUS.conflict, conflict);
    const res = (await api.fetch('/api/tags', { method: 'POST', body: '{"name":"a"}' })) as {
      json: () => Promise<{ error: { code: string; message?: string } }>;
    };
    const body = await res.json();
    expect(body.error.code).toBe('conflict');
    expect(body.error.message).toBeUndefined();
    expect(api.violations()).toEqual(['POST /api/tags 409: the page reads error.message, which the API never sends']);
  });

  it('refuses an error that is not one the API sends', () => {
    expect(() => parsedError(STATUS.unprocessable, { code: 'validation' })).toThrow();
  });

  const refusedRead = async (status: number, error: unknown, read: (body: any) => void) => {
    const api = contract().refuse('DELETE', PATH.tagById, status, error);
    const res = (await api.fetch('/api/tags/tag-1', { method: 'DELETE' })) as { json: () => Promise<unknown> };
    read(await res.json());
    return api.violations();
  };

  it('answers a status the route does not declare with the error schema of that status', async () => {
    const violations = await refusedRead(STATUS.conflict, conflict, (body) => body.error.code);
    expect(violations).toEqual([]);
  });

  it('holds the reads of an error to the shapes that parse that very body', async () => {
    const onConflict = await refusedRead(STATUS.conflict, conflict, (body) => body.error.query);
    expect(onConflict).toEqual(['DELETE /api/tags/:id 409: the page reads error.query, which the API never sends']);
    const onDuplicate = await refusedRead(STATUS.conflict, tagErrors.duplicateName('work'), (body) => [
      body.error.name,
      body.error.issues,
    ]);
    expect(onDuplicate).toEqual(['DELETE /api/tags/:id 409: the page reads error.issues, which the API never sends']);
    const onValidation = await refusedRead(STATUS.unprocessable, validation(['no']), (body) => body.error.issues);
    expect(onValidation).toEqual([]);
  });

  it('reports a request that no answer was given for', async () => {
    const api = contract();
    await expect(api.fetch(PATH.tags)).rejects.toThrow();
    expect(api.violations()).toEqual(['GET /api/tags: no answer was given for this route']);
  });
});

describe('api-contract: the error replies the tests give', () => {
  const BUCKETS = {
    [STATUS.notFound]: NotFoundErrorOut,
    [STATUS.conflict]: ConflictErrorOut,
    [STATUS.unprocessable]: ValidationErrorOut,
  };

  it('are the schema every mounted route declares for that status, so a divergent route fails here', () => {
    const divergent = buildRouteDefinitions(documentationContext('0.0.0-test')).flatMap((route) =>
      Object.entries(BUCKETS)
        .filter(([status]) => status in route.responses)
        .filter(([status, bucket]) => {
          const declared = (route.responses as Record<string, { content?: Record<string, { schema: unknown }> }>)[
            status
          ];
          return declared?.content?.['application/json']?.schema !== bucket;
        })
        .map(([status]) => `${route.method.toUpperCase()} ${route.path} ${status}`),
    );
    expect(divergent).toEqual([]);
  });
});
