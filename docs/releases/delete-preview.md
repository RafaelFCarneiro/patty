# Release note: deletes confirmed by their preview

```text
feat!: confirm every delete by its preview

BREAKING CHANGE: every delete (MCP tools and REST DELETE routes) now takes two calls. Without a confirmation,
nothing is deleted: MCP answers status needs_confirmation, REST answers 428, both with a preview and a
confirmation value valid for 5 minutes. Send that value back (MCP: confirmation argument; REST: JSON body
{"confirmation": "..."}) to delete. The old confirm: true / ?confirm=true is removed.
```
