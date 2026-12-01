# Changelog

Each release's section is published as its patch notes (Box Launcher shows them before you update). Write one section per version, newest first, titled `## <version>`.

## 0.2.0

**Flows tell you how sure they are**
- Every step is marked exact or `~` guess. A flow lists every database or cloud service it reaches, not only the first, so Stop no longer looks like it writes to SQL.
- Data steps say what they do: READ or WRITE with the operation (for example Cosmos upsert and create, SQL exec). Each flow shows the status codes it can answer with and the env variables it reads.

**Understands `createService({ store, directory })` code**
- The functions a factory returns (`service.start()`, `store.setActive()`) are steps you can search, with callers, callees and line numbers.
- When one method has several versions (SQL and fake directory), all are listed with the setting that picks one.

**More of the real path**
- Start and Stop begin at the right button, through the hook that calls the API.
- Middleware and a patched `fetch` show before the route.

**New tools**
- Copy a flow as ASCII, Mermaid (sequence, flowchart) or markdown with file:line.
- Structure and class diagram of a function; Where used for a claim, env variable or header; keys of a config type.
- Steps whose file is uncommitted are flagged, and the tests that cover a step are listed.
- Curated flows: `check` suggests the new file name after a rename, `draft` writes a starter flows file.

Note: the files are not code-signed yet, so macOS or Windows may warn on first open.

## 0.1.0

First release: scan a Node project and see routes, files and functions as animated flows.
