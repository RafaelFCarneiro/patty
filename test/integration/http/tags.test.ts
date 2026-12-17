import { describe, expect, it } from 'vitest';
import { setupHttpTest } from './setup.js';

const { inject, injectDelete } = setupHttpTest();

describe('GET /api/tags', () => {
  it('lists tags', async () => {
    const res = await inject({ method: 'GET', url: '/api/tags' });
    expect(res.statusCode).toBe(200);
    expect(Array.isArray(res.json())).toBe(true);
  });
});

describe('POST /api/tags', () => {
  it('creates a tag (201)', async () => {
    const res = await inject({ method: 'POST', url: '/api/tags', payload: { name: 'new-tag' } });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toHaveProperty('id');
    expect(res.json().name).toBe('new-tag');
  });

  it('rejects duplicate tag (409)', async () => {
    await inject({ method: 'POST', url: '/api/tags', payload: { name: 'dup-tag' } });
    const res = await inject({ method: 'POST', url: '/api/tags', payload: { name: 'dup-tag' } });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toHaveProperty('error.code', 'duplicate_name');
  });

  it('tags are case-sensitive', async () => {
    await inject({ method: 'POST', url: '/api/tags', payload: { name: 'Case-Tag' } });
    const res = await inject({ method: 'POST', url: '/api/tags', payload: { name: 'case-tag' } });
    expect(res.statusCode).toBe(201);
  });

  it('rejects empty name (422)', async () => {
    const res = await inject({ method: 'POST', url: '/api/tags', payload: { name: '' } });
    expect(res.statusCode).toBe(422);
  });
});

describe('DELETE /api/tags/:id', () => {
  it('deletes nothing without a confirmation: a 428 with the preview, then the confirmation deletes it', async () => {
    const id = (await inject({ method: 'POST', url: '/api/tags', payload: { name: 'del-tag' } })).json().id;
    const preview = await inject({ method: 'DELETE', url: `/api/tags/${id}` });
    expect(preview.statusCode).toBe(428);
    expect(preview.json()).toMatchObject({
      status: 'needs_confirmation',
      deleted: false,
      wouldDelete: { tag: 'del-tag', transactions: 0 },
    });
    expect((await inject({ method: 'GET', url: '/api/tags' })).json()).toContainEqual({ id, name: 'del-tag' });

    const res = await injectDelete({
      method: 'DELETE',
      url: `/api/tags/${id}`,
      payload: { confirmation: preview.json().confirmation },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ deleted: true });
  });

  it('refuses a value that is not a confirmation, naming the route to preview again', async () => {
    const id = (await inject({ method: 'POST', url: '/api/tags', payload: { name: 'forged-tag' } })).json().id;
    const res = await injectDelete({ method: 'DELETE', url: `/api/tags/${id}`, payload: { confirmation: 'forged' } });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatchObject({ code: 'confirmation_invalid', hint: 'use DELETE /api/tags/:id' });
  });

  it('returns deleted:false for unknown tag', async () => {
    const res = await injectDelete({ method: 'DELETE', url: '/api/tags/00000000-0000-0000-0000-000000000000' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveProperty('deleted', false);
  });
});
