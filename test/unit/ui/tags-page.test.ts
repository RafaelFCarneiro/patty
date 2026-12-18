import { describe, expect, it } from 'vitest';
import { conflict, validation } from '../../../src/models/error.js';
import { tagErrors } from '../../../src/models/tag.js';
import { contract, PATH, STATUS, TEST_CONFIRMATION } from './api-contract.js';
import { fill, LANGUAGES, loadPage, submit, tableOf, messagesOf, type Fragment } from './fragment-sandbox.js';

// ui/dashboards/tags.html against the API: what it sends, what it reads, and how it words each refusal. `fetch` is
// the contract's: every request is checked against its route's schemas, every field read against its response schema.

const WORK = { id: 'tag-work', name: 'work' };
const TRAVEL = { id: 'tag-travel', name: 'travel' };

const html = (fragment: Fragment, id: string) => fragment.document.getElementById(id).innerHTML as string;

const pageWith = (locale: string, api = contract().serve('GET', PATH.tags, [WORK, TRAVEL])) => {
  const { fragment } = loadPage('tags', locale, api);
  return { fragment, api };
};

const createTag = (fragment: Fragment, name = ' work ') => {
  fragment.document.getElementById('tag-name').value = name;
  return fragment.sandbox.tagsPage.handleCreateTag(submit);
};
const deleteTag = (fragment: Fragment, answer = true) => {
  const asked: string[] = [];
  fragment.sandbox.confirm = (question: string) => {
    asked.push(question);
    return answer;
  };
  return Promise.resolve(fragment.sandbox.tagsPage.handleDeleteTag(WORK.id, WORK.name)).then(() => asked);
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
    api.serve('POST', PATH.tags, WORK, 201);
    await createTag(fragment);
    expect(api.writes).toEqual([{ method: 'POST', url: PATH.tags, body: { name: 'work' } }]);
    expect(api.violations()).toEqual([]);
  });

  it('deletes a tag by its id in two steps: the preview shown to the person, then its confirmation', async () => {
    const { fragment, api } = pageWith('en-US');
    api.previewFirst('DELETE', PATH.tagById, { tag: WORK.name, transactions: 3 }).serve('DELETE', PATH.tagById, {
      deleted: true,
    });
    const asked = await deleteTag(fragment);
    expect(asked).toEqual([
      fill(tableOf(fragment, 'en').confirm_delete_tag as string, { name: 'work', transactions: '3' }),
    ]);
    expect(api.writes).toEqual([
      { method: 'DELETE', url: `/api/tags/${WORK.id}`, body: {} },
      { method: 'DELETE', url: `/api/tags/${WORK.id}`, body: { confirmation: TEST_CONFIRMATION } },
    ]);
    expect(api.violations()).toEqual([]);
  });

  it('a no to the preview sends nothing more and says nothing', async () => {
    const { fragment, api } = pageWith('en-US');
    api.previewFirst('DELETE', PATH.tagById, { tag: WORK.name, transactions: 0 });
    await deleteTag(fragment, false);
    expect(api.writes).toEqual([{ method: 'DELETE', url: `/api/tags/${WORK.id}`, body: {} }]);
    expect(messagesOf(fragment)).toEqual([]);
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
    const path = method === 'POST' ? PATH.tags : PATH.tagById;
    api.refuse(method, path, status, error);
    await run(fragment);
    expect(api.violations()).toEqual([]);
    return { fragment, messages: messagesOf(fragment), api };
  };

  it('a name already taken, when creating', async () => {
    const { fragment, messages } = await refusal(createTag, STATUS.conflict, tagErrors.duplicateName(WORK.name));
    expect(messages).toEqual([tableOf(fragment, key).toast_create_duplicate]);
  });

  it('a concurrent update, when creating', async () => {
    const { fragment, messages } = await refusal(createTag, STATUS.conflict, conflict);
    expect(messages).toEqual([tableOf(fragment, key).toast_conflict]);
  });

  it('a validation refusal of the create, with the reasons the server gives', async () => {
    const { messages } = await refusal(createTag, STATUS.unprocessable, validation(['Too small: name']));
    expect(messages).toEqual(['Too small: name']);
  });

  it('a concurrent update, when deleting', async () => {
    const { fragment, messages } = await refusal(deleteTag, STATUS.conflict, conflict, 'DELETE');
    expect(messages).toEqual([tableOf(fragment, key).toast_conflict]);
  });

  it('a refusal it has no better words for, in its own generic words', async () => {
    const { fragment, messages } = await refusal(deleteTag, STATUS.unprocessable, validation([]), 'DELETE');
    expect(messages).toEqual([tableOf(fragment, key).toast_delete_error]);
  });
});
