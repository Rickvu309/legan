# Shared synced data

The shape of every kind of synced data, written once. The app (`app/src`) and the server (`server/src`) both import these types. The folder holds types only and depends on nothing.

## Use

- Import with `import type`, naming the real file: `import type { Doc, Synced } from '../../../../shared/index.ts'`. Never a value import: the server's Docker image copies only `server/`, and Node erases `import type` before it runs a file, so the image runs without this folder.
- `SyncedRecords`, `SyncedValues` and `SyncedMaps` map each key of `SYNCED` (`app/src/lib/remote/keys.ts`) to its shape: the element of a records list, the value, or the entry of a map. `SYNCED` is typed by `SyncedKinds`, so the runtime list and these maps cannot drift.
- `Synced` is the store under those keys. Keys in `UnseededKey` are missing until the first sync.
- `CollectionData` is what a record holds on the wire, by collection name: a records element without its `id` guarantee (`Stored<T>`, because the server writes records with no `id` in their data), `{ value }` for a map entry and for `storeValues`, `{ ids }` for `storeOrder`, and server-written activity as `FoldedActivity`. `DataOf<C>` falls back to `Record<string, unknown>` for a collection the map does not name.
- On the server, `WorkspaceHandle.get`, `list` and `mutate` take the collection as a type parameter. A literal collection (`'documents'`) gives typed data; a `string` keeps `Record<string, unknown>`. Tests that write deliberately partial fixtures call `mutate<string>(...)`.

## Change a shape

A field is optional unless every writer sets it, in the app (seed and demo data, page `data.js`, store writes) and on the server. Add `| null` when a writer sets null. Use a string-literal union only for a set the code closes. When you add a synced key, add it to `SYNCED` and to one of the three maps; `npm run typecheck` in `app/` fails until both agree. A shared change runs both type checks (`node ci/run.mjs quick`).
