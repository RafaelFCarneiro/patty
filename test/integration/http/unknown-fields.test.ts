import { describe, expect, it } from 'vitest';
import { documentationContext } from '../../../src/diplomat/http/context.js';
import { buildRouteDefinitions } from '../../../src/diplomat/http/routes.js';
import { setupHttpTest } from './setup.js';

const { inject } = setupHttpTest();

const UNKNOWN_FIELD = 'notAField';
const UNKNOWN_FIELD_ISSUE = `Unrecognized key: "${UNKNOWN_FIELD}"`;
const ROUTE_PARAM = /:[A-Za-z]+/g;
const PARAM_VALUE = 'x';

const bodyRoutes = buildRouteDefinitions(documentationContext('0.0.0-test')).filter(
  (route) => (route.request as { body?: unknown } | undefined)?.body !== undefined,
);

describe('a REST body with a field its route does not take', () => {
  it('covers every route that documents a body', () => {
    expect(bodyRoutes.length).toBeGreaterThan(0);
  });

  it.each(bodyRoutes.map((route) => [`${route.method.toUpperCase()} ${route.path}`, route] as const))(
    '%s answers 422 naming the field',
    async (_label, route) => {
      const res = await inject({
        method: route.method.toUpperCase() as 'POST' | 'PATCH',
        url: route.path.replace(ROUTE_PARAM, PARAM_VALUE),
        payload: { [UNKNOWN_FIELD]: 1 },
      });
      expect(res.statusCode).toBe(422);
      expect(res.json().error.issues).toContain(UNKNOWN_FIELD_ISSUE);
    },
  );

  it('a well-formed body with one extra field is refused for that field alone', async () => {
    const res = await inject({
      method: 'POST',
      url: '/api/accounts',
      payload: {
        name: 'Strict body account',
        type: 'checking',
        currency: 'USD',
        initialBalance: 1,
        [UNKNOWN_FIELD]: 1,
      },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.issues).toEqual([UNKNOWN_FIELD_ISSUE]);
  });

  it('a nested statement item keeps its own closed schema', async () => {
    await inject({
      method: 'POST',
      url: '/api/accounts',
      payload: { name: 'Strict items', type: 'checking', currency: 'USD', initialBalance: 1 },
    });
    const res = await inject({
      method: 'POST',
      url: '/api/accounts/statement',
      payload: {
        account: 'Strict items',
        items: [{ type: 'expense', description: 'Line', amount: 1, [UNKNOWN_FIELD]: 1 }],
      },
    });
    expect(res.statusCode).toBe(422);
    expect(JSON.stringify(res.json().error.issues)).toContain(UNKNOWN_FIELD);
  });

  it('writes nothing: a create with a misspelled field is refused, not stored with the field dropped', async () => {
    const name = 'Strict body tag';
    const refused = await inject({ method: 'POST', url: '/api/tags', payload: { name, colour: 'red' } });
    expect(refused.statusCode).toBe(422);
    const tags = (await inject({ method: 'GET', url: '/api/tags' })).json() as Array<{ name: string }>;
    expect(tags.map((tag) => tag.name)).not.toContain(name);
  });

  it('a body with only known fields still decodes', async () => {
    const res = await inject({ method: 'POST', url: '/api/tags', payload: { name: 'Strict body known' } });
    expect(res.statusCode).toBe(201);
  });
});

const pathParamRoutes = bodyRoutes.filter((route) => route.path.match(ROUTE_PARAM));

describe('a REST body that repeats the key its path names', () => {
  it.each(pathParamRoutes.map((route) => [`${route.method.toUpperCase()} ${route.path}`, route] as const))(
    '%s answers 422 naming the key instead of letting the path overwrite it',
    async (_label, route) => {
      const key = (route.path.match(ROUTE_PARAM)?.[0] ?? '').slice(1);
      const res = await inject({
        method: route.method.toUpperCase() as 'POST' | 'PATCH',
        url: route.path.replace(ROUTE_PARAM, PARAM_VALUE),
        payload: { [key]: 'other' },
      });
      expect(res.statusCode).toBe(422);
      expect(res.json().error.issues).toContain(`Unrecognized key: "${key}"`);
    },
  );
});
