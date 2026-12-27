import * as historyController from '../../../controllers/history.js';
import { ListChangesArgsSchema } from '../../../wire/in/history.js';
import { READ_ONLY } from '../annotations.js';
import { defineTool } from '../definition.js';
import { withUntrustedRecords } from '../instructions.js';
import { fromResult } from '../respond.js';
import { ToolName } from '../tool-name.js';

const listChangesDescription =
  'The history of changes to the records: what was added, edited and deleted, when and by whom, newest first. ' +
  'Each item is one call that changed something, with `counts` by type and kind and its first `changes` ' +
  '(old and new values per field; `changeCount` says how many there are). Filter by `who`, `via`, `from`/`to`, ' +
  '`type` or `record` (a record id: that record’s own history); pass `action` to read one action whole, its ' +
  'changes paged. The first page lists the `callers` to filter by. History starts when it began to be recorded, ' +
  'and nothing here can undo a change. Values are raw (dates YYYY-MM-DD, types like `expense`).';

const listChangesTool = defineTool({
  name: ToolName.enum.list_changes,
  config: {
    annotations: READ_ONLY,
    title: 'List changes',
    description: withUntrustedRecords(listChangesDescription),
    inputSchema: ListChangesArgsSchema.shape,
  },
  handle: async (args, { deps }) => fromResult(await historyController.list(deps, args)),
});

export const historyTools = [listChangesTool];
