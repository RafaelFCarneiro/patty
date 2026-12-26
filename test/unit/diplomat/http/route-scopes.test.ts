import { describe, expect, it } from 'vitest';
import { documentationContext } from '../../../../src/diplomat/http/context.js';
import { buildRouteDefinitions } from '../../../../src/diplomat/http/routes.js';
import { defaultScopeForMethod } from '../../../../src/logic/auth/scope.js';
import { READ_SCOPE, Scope, WRITE_SCOPE } from '../../../../src/models/auth/scope.js';

const definitions = buildRouteDefinitions(documentationContext('0.0.0'));

describe('REST route scopes (ADR-033 §3)', () => {
  it('names the two scopes the enum defines', () => {
    expect([READ_SCOPE, WRITE_SCOPE]).toEqual([Scope.enum['patty:read'], Scope.enum['patty:write']]);
  });

  it('every route definition declares a scope, and it is the default method rule', () => {
    expect(definitions.length).toBeGreaterThan(50);
    const disagreeing = definitions
      .filter(({ method, scope }) => scope !== defaultScopeForMethod(method))
      .map(({ method, path, scope }) => `${method.toUpperCase()} ${path} declares ${scope}`);
    expect(disagreeing).toEqual([]);
  });

  it.each([
    'post /api/assets',
    'patch /api/assets/:asset',
    'delete /api/assets/:asset',
    'delete /api/assets/:asset/prices/:asOf',
    'post /api/asset-prices/bulk',
    'post /api/investment-events/open',
  ])('%s needs the write scope', (route) => {
    const found = definitions.find(({ method, path }) => `${method} ${path}` === route);
    expect(found?.scope).toBe(WRITE_SCOPE);
  });

  it('no non-GET route is readable with a read-only token', () => {
    const writes = definitions.filter(({ method }) => method !== 'get');
    expect(writes.length).toBeGreaterThan(25);
    for (const { scope } of writes) expect(scope).toBe(WRITE_SCOPE);
  });
});
