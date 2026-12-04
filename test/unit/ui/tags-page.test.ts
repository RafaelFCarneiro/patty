import { describe, expect, it } from 'vitest';
import { contract } from './api-contract.js';
import { LANGUAGES, loadFragment } from './fragment-sandbox.js';

// ui/dashboards/tags.html against the API: what it sends, what it reads, and how it words each refusal. `fetch` is
// the contract's: every request is checked against its route's schemas, every field read against its response schema.
type Fragment = ReturnType<typeof loadFragment>;

const submit = { preventDefault() {} };
const TAGS = '/api/tags';
const TAG_BY_ID = '/api/tags/:id';
const WORK = { id: 'tag-work', name: 'work' };
const TRAVEL = { id: 'tag-travel', name: 'travel' };

const tableOf = (fragment: Fragment, key: string) => fragment.scope.TRANSLATIONS[key] as Record<string, string>;
const messagesOf = (fragment: Fragment) => fragment.toasts.map((toast) => toast.message);
const html = (fragment: Fragment, id: string) => fragment.document.getElementById(id).innerHTML as string;

const pageWith = (locale: string, api = contract().serve('GET', TAGS, [WORK, TRAVEL])) => {
  const fragment = loadFragment('tags', { locale });
  fragment.sandbox.fetch = api.fetch;
  return { fragment, api };
};

const createTag = (fragment: Fragment, name = ' work ') => {
  fragment.document.getElementById('tag-name').value = name;
  return fragment.sandbox.tagsPage.handleCreateTag(submit);
};
const deleteTag = (fragment: Fragment) => {
  fragment.sandbox.confirm = () => true;
  return fragment.sandbox.tagsPage.handleDeleteTag(WORK.id, WORK.name);
};

describe('tags.html talks to the API in its real shapes', () => {
  it('loads the list: it reads only fields the tag schema has, and draws each name', async () => {
    const { fragment, api } = pageWith('en-US');
    await fragment.scope.loadTagsData();
    expect(html(fragment, 'tags-list')).toContain('travel');
    expect(html(fragment, 'tags-list')).toContain('work');
    expect(api.violations()).toEqual([]);
  });

  it('creates a tag with the trimmed name and nothing else, and reads nothing of the answer', async () => {
    const { fragment, api } = pageWith('en-US');
    api.serve('POST', TAGS, WORK, 201);
    await createTag(fragment);
    expect(api.writes).toEqual([{ method: 'POST', url: TAGS, body: { name: 'work' } }]);
    expect(api.violations()).toEqual([]);
  });

  it('deletes a tag by its id, in the path', async () => {
    const { fragment, api } = pageWith('en-US');
    api.serve('DELETE', TAG_BY_ID, { deleted: true });
    await deleteTag(fragment);
    expect(api.writes).toEqual([{ method: 'DELETE', url: `/api/tags/${WORK.id}` }]);
    expect(api.violations()).toEqual([]);
  });
});

describe.each(LANGUAGES)('tags.html in %s words every refusal the API sends', (tag, key) => {
  const refusal = async (
    run: (fragment: Fragment) => Promise<unknown>,
    status: number,
    error: unknown,
    method = 'POST',
  ) => {
    const { fragment, api } = pageWith(tag);
    const path = method === 'POST' ? TAGS : TAG_BY_ID;
    api.refuse(method, path, status, error);
    await run(fragment);
    return { fragment, messages: messagesOf(fragment), api };
  };

  it('a name already taken, when creating', async () => {
    const { fragment, messages, api } = await refusal(createTag, 409, {
      code: 'duplicate_name',
      entity: 'tag',
      name: 'work',
    });
    expect(messages).toEqual([tableOf(fragment, key).toast_create_duplicate]);
    expect(api.violations()).toEqual([]);
  });

  it('a concurrent update, when creating', async () => {
    const { fragment, messages } = await refusal(createTag, 409, { code: 'conflict' });
    expect(messages).toEqual([tableOf(fragment, key).toast_conflict]);
  });

  it('a validation refusal of the create, with the reasons the server gives', async () => {
    const { messages } = await refusal(createTag, 422, { code: 'validation', issues: ['Too small: name'] });
    expect(messages).toEqual(['Too small: name']);
  });

  it('a concurrent update, when deleting', async () => {
    const { fragment, messages } = await refusal(deleteTag, 409, { code: 'conflict' }, 'DELETE');
    expect(messages).toEqual([tableOf(fragment, key).toast_conflict]);
  });

  it('a refusal it has no better words for, in its own generic words', async () => {
    const { fragment, messages } = await refusal(deleteTag, 422, { code: 'validation', issues: [] }, 'DELETE');
    expect(messages).toEqual([tableOf(fragment, key).toast_delete_error]);
  });
});
