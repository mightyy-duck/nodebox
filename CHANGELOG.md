# Changelog

Each release's section is published as its patch notes (Box Launcher shows them before you update). Write one section per version, newest first, titled `## <version>`.

## 0.3.1

**Clearer architecture page**
- Lane names and panel headings are plain sentence case, node text is larger, and the hints say what to click.
- Findings can be opened with the keyboard, with a visible focus outline.
- On a narrow window the findings panel moves under the diagram.
- Buttons are named the same way everywhere: "Play story", "Copy as Mermaid", "Hide what changed".

## 0.3.0

**Architecture on one page** (sidebar: "Architecture & diagnosis")
- The whole system as about 8-18 components (folders) in trust-boundary bands: browser, server, data stores, cloud. Lines are imports and API calls, thicker means more. The main request path is drawn in orange and numbered. Each box shows its issue count.

**Architecture Diagnosis**
- Finds import rings (cycles) between files and between folders, tightly coupled folders, complexity hotspots (decision points and length) and layer breaks (browser code importing server code or a database package, low-level code importing UI).
- Star map: folders around a ring, every file link drawn across it, rings in red. Click a finding to see it. Each finding has a "Copy fix task" you can paste to your coding agent.
- Command line: `nodebox diagnose` (exit code 1 when something serious is found), `nodebox arch` (ASCII, Mermaid, JSON).

**What changed (PR / branch walkthrough)**
- Marks on the diagram the components a branch changed, the functions touched, and the routes and pages that run through that code. `nodebox pr [--base ref]` prints it as markdown with a Mermaid diagram for a pull request description.

**Story and video**
- Story plays the architecture as captioned steps: what changed, the main request step by step, the top findings. Export video saves a 1080p WebM.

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
