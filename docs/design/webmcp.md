# Design: WebMCP page tools and the agent highlight

**Status: built, behind the `webmcp` feature flag (default off).** This page
describes WebMCP support in `packages/web`: the tools, the code each tool
calls, the highlight overlay and the tests. It has not been tried in ChatGPT
desktop yet (see "Tests").

## The need

A user wants an agent to build queries and query groups while the user watches
the sqlib screen. The MCP connector (lane A in
[assistant-surfaces.md](assistant-surfaces.md)) writes through the HTTP API.
The open tab then updates through the change feed
(`packages/web/src/composables/useLibraryEvents.ts`), but only after a save.
The user does not see edits as they happen, and every agent edit is a new
saved version.

WebMCP lets a page register tools that an agent in the same browser can call.
The tools run in the page, as the signed-in user, against the page's own state.
An agent can then type into a draft, wire a canvas and press Run, and the user
sees each step.

## State of WebMCP, 29 November 2026

- The spec is a W3C Community Group draft, dated 24 November 2026
  (<https://webmachinelearning.github.io/webmcp/>). The API is
  `document.modelContext`. Older guides use `navigator.modelContext`, which the
  July 2026 draft moved.
- ChatGPT desktop calls page tools in its built-in browser while the page is
  open
  ([OpenAI help](https://help.openai.com/en/articles/20001423-using-site-tools-in-the-chatgpt-desktop-app)).
- Chrome 149 and Edge 150 run origin trials. Brave lists support in Leo.
- Claude does not call page tools. The request is open as
  [anthropics/claude-code#76809](https://github.com/anthropics/claude-code/issues/76809).
- The `@w3c/webmcp-polyfill` npm package provides `document.modelContext`
  where the browser does not. I have not tried it.

The parts of the API this plan uses:

| Member | Use here |
| --- | --- |
| `registerTool(tool, { signal })` | Register a tool. Abort the signal to remove it. There is no `unregisterTool`. |
| `tool.name` | 1 to 128 characters: ASCII letters, digits, `_`, `-`, `.`. |
| `tool.title` | The label the highlight shows. |
| `tool.inputSchema`, `tool.outputSchema` | JSON Schema. |
| `tool.annotations` | `readOnlyHint`, `consequentialHint`, `untrustedContentHint`. |
| `execute(input, { signal })` | Returns any value. The browser serialises it to JSON. |
| `toolactivated` event | Carries `toolName`. The overlay can listen to it. |

The spec has no tool count limit. A third-party guide says ChatGPT disables
WebMCP on a page that registers too many tools. I could not confirm that or
find the number, so this plan keeps the count low (see "Tool count").

## Map to the MCP tools: not one to one

The MCP catalogue (`packages/tools/src/tools.ts`) has 105 tools. Each one is an
HTTP call that reads or writes saved records. A one-to-one copy as page tools
has three problems:

1. A write saves a version at once. The user sees the result, not the edit.
2. The agent bypasses the browser drafts (`useCallableDrafts.ts`), so the
   screen and the record disagree until the change feed catches up.
3. 105 tools is far above the count this design targets (see "Tool count").

Page tools act on what is on the screen. There are two groups:

- **Screen tools** change the page: open a record, set draft text, add a node
  on the canvas, run, save. Each one calls code that the web app already has.
- **Read tools** fetch records that are not on the screen. `records.get` sends
  `GET <path>/<id>` or `GET <path>/<id>/versions/<n>` with `authorizedFetch`.
  The paths are a table in `useWebMcp.ts` (`RECORD_KINDS`).

The read tools do not reuse the catalogue `buildRequest`. `packages/web` does
not depend on `packages/tools`, and that package imports a
`@sparql-query-lib/contracts` subpath that the web build does not resolve. A
table of seven paths was smaller than that change.

No page tool deletes a saved record. `group.remove` and `notebook.removeCell`
delete a node, an edge or a cell from the open draft only.

```mermaid
flowchart LR
  agent[Agent in ChatGPT desktop] -- calls tool --> page[sqlib page]
  page -- screen tools --> state[Drafts, canvas state, router]
  page -- read tools --> api[sqlib API]
  state -- save --> api
  page -- pointAt, begin --> overlay[Highlight overlay]
```

## What each screen tool calls

Each work area builds its tools inside its own `setup`, next to the functions
its buttons call. A tool calls the same function as the button: for example,
`query.run` calls `executeQuery`, and `group.connect` calls
`graph.connectNodes`. An agent edit is a draft edit, so it autosaves to the
browser the way typing does.

`lib/webmcp/editorTools.ts` builds the tools that the editor areas share:
`setText`, `editText`, `setDetails`, `run`, `save` and `discard`. An area
passes the functions it has, and gets only those tools.

## The tools

Names use the catalogue style: `area.verb`. A tool registers when its screen
mounts and is removed when the screen unmounts (`usePageTools`), the same
scoping that `useCommand` uses.

### Always registered (`composables/useWebMcp.ts`)

| Tool | Does | Annotations |
| --- | --- | --- |
| `screen.get` | Return the section, the open record and its state, the editor text, the last error, the active library | read only, untrusted content |
| `screen.open` | Open a section, a record or a version | |
| `library.list` | List the libraries and the active one | read only |
| `library.switch` | Make another library active | |
| `library.search` | Find records by words, tag or kind in the active library | read only, untrusted content |
| `records.get` | Read a saved record or version that is not open | read only, untrusted content |
| `backends.list` | List backends | read only |
| `records.new` | Open a new scratch query, query group, rule set or data graph | |

### Editor tools (`lib/webmcp/editorTools.ts`)

| Tool | Does | Annotations |
| --- | --- | --- |
| `<area>.setText` | Replace the editor text | |
| `<area>.editText` | Replace one exact string in the editor text | |
| `<area>.setDetails` | Set the name and the description | |
| `<area>.run` | Run what is on screen and return a capped result | untrusted content |
| `<area>.save` | Save a new version, with an optional name for a new record | consequential |
| `<area>.discard` | Throw the unsaved edits away | consequential |

`editText` fails when the string is absent or occurs more than once. That rule
matches the edit tools agents already know, and it stops an edit landing in
the wrong place.

### Per screen

| Screen | Editor tools | Other tools |
| --- | --- | --- |
| Query | all six | `query.format`, `query.setBackend`, `query.setArguments` |
| Query group | `setDetails`, `run`, `save`, `discard` | `group.getGraph`, `group.addNode`, `group.addStep`, `group.assignQuery`, `group.connect`, `group.setEdge`, `group.setNode`, `group.remove`, `group.applyTemplate` |
| Rule set | all six | none |
| Data graph | all but `run` | `dataGraph.setFormat` |
| Argument set | `setDetails`, `save`, `discard` | `argumentSet.setValues` |
| Notebook | none | `notebook.get`, `notebook.addCell`, `notebook.setMarkdown`, `notebook.renameValue`, `notebook.removeCell`, `notebook.run`, `notebook.runAll`, `notebook.setTitle`, `notebook.save` |

`query.setArguments` and `argumentSet.setValues` take SPARQL Results JSON, one
document per VALUES clause, matched by `head.vars`. The MCP tools use the same
form.

### Tool count

The count at any time is 8 global tools plus the tools of the open screen. The
largest screen is the query group, with 13 tools, which gives 21. The query
screen gives 18 and the notebook 17.

### Results and untrusted text

A run returns at most 50 rows and the total row count, or at most 4,000
characters of a graph or text body (`lib/webmcp/results.ts`). The person
already sees the full result. Every tool that returns user-typed text (names,
query bodies, backend errors) sets `untrustedContentHint`. The same rule is in
`api/src/assistant/screen-context.ts`: the text is data.

### Errors

Every call goes through `runTool` in `lib/webmcp/pageTools.ts`:

1. Check the input against the tool's JSON Schema (`lib/webmcp/schema.ts`).
2. Start the activity pill and ring the target.
3. Run the tool.
4. Return its result, or `{ error }` with a message the agent can act on.

A failure is a result. The draft maps a rejected promise to a bare
`OperationError`, which loses the message.

## The agent highlight

When a tool acts on the screen, the page marks where. The overlay
(`components/AgentHighlight.vue`) draws a ring on the target element with the
tool's `title` next to it, and one pulse. It scrolls the target into view
first.

```mermaid
sequenceDiagram
  participant A as Agent
  participant T as runTool
  participant O as Overlay
  participant S as Screen
  A->>T: execute(input)
  T->>O: begin(title), pointAt(target, title)
  O->>S: scroll into view, ring, pulse
  T->>S: change state, after 400 ms
  T-->>A: result
  O->>S: remove the ring after 1.5 s
```

- **Target.** A tool names its target as a CSS selector. The selectors reuse
  the `data-testid` attributes the screens already have (`run-bar-run`,
  `save`, `details-name`, `notebook-cell-<id>`), the VueFlow node and edge
  attributes on the canvas, and a new `data-section` attribute on the rail
  buttons.
- **Pace.** The tool waits 400 ms (`PACE_MS`) between the ring and the change,
  so the person can follow. With the highlight off, there is no ring and no
  wait.
- **Toggle.** The command `view.agentHighlight` ("Toggle agent highlight") in
  the View group of the command palette, and "Show agent actions" in the
  account menu. The choice is kept in `localStorage` under
  `sqlib.agentHighlight`. The default is on.
- **Motion.** With `prefers-reduced-motion`, the ring has no pulse and the
  scroll is instant.
- **On-screen text.** The label is the tool title only, such as "Run query".
  It follows the rules in `CLAUDE.md` for on-screen text.
- **Activity pill.** While a call runs, a pill at the top of the window shows
  the tool title, whether the ring is on or off. ChatGPT shows its own list of
  calls, so the app keeps no history.

The editor does not mark the changed lines. The ring on the editor shows where
the change is. The overlay does not listen to `toolactivated`, because every
page tool goes through `runTool`.

## Connection and the flag

`useWebMcp`, called once from `app.vue`, declares the global tools. With the
`webmcp` flag on, it looks for `document.modelContext`, then
`navigator.modelContext`, at 0, 500, 1,500 and 4,000 ms, because a host can
inject the object after load. It hands every declared tool to the first one it
finds. With the flag off, no tool reaches the browser and the overlay is not
mounted.

`lib/webmcp/modelContext.ts` removes a tool by aborting the signal passed to
`registerTool`. It also calls `unregister()` when `registerTool` returns an
object that has one, as Chrome builds before 150 do.

## Code layout

| Path | Contents |
| --- | --- |
| `packages/types/src/featureFlags.ts` | Flag `webmcp`, env `FEATURE_WEBMCP`, default off |
| `packages/web/src/lib/webmcp/modelContext.ts` | Find the model context, register and remove a tool |
| `packages/web/src/lib/webmcp/schema.ts` | Input checks for the JSON Schema subset the tools use |
| `packages/web/src/lib/webmcp/pageTools.ts` | The registry, `runTool`, connect and disconnect |
| `packages/web/src/lib/webmcp/editorTools.ts` | The shared editor tools |
| `packages/web/src/lib/webmcp/results.ts` | Capped result summaries |
| `packages/web/src/composables/usePageTools.ts` | Scope-bound registration, and the screen report `screen.get` reads |
| `packages/web/src/composables/useWebMcp.ts` | Global tools and the connection |
| `packages/web/src/composables/useAgentHighlight.ts` | Highlight state, toggle, pace |
| `packages/web/src/components/AgentHighlight.vue` | The overlay, mounted once in `app.vue` |
| Work areas and `pages/notebook.vue` | Each screen's tools and screen report |

The static Rail demo runs the API in the browser (#275). The tools call the
same client there, so they should work in that demo with no extra code. I have
not tested this.

## Tests

1. Unit tests (Vitest) in `packages/web/test/lib/webmcp/`: the schema checks,
   the registry and `runTool`, the model context shapes, the result summaries
   and the editor tools.
2. Playwright tests in `packages/web/tests/e2e/webmcp.spec.ts`, with a fake
   `document.modelContext` injected by `addInitScript` and the flag set through
   a mocked `config.json`. They check that no tool registers with the flag off,
   that the query tools come and go with the query screen, that an edit shows
   in the editor with the ring and the pill, and that the ring stays off when
   the highlight is off.
3. A manual check in ChatGPT desktop: build a query, run it, save it, then
   build a two-step group. This is not done yet.

## Decisions

1. `query.save` and the other save tools do not ask the person in the page.
   ChatGPT asks before some actions, and the save tools carry
   `consequentialHint`. Review after the manual check.
2. The highlight is on by default, because the flag is off by default and a
   person who turns WebMCP on wants to see it.
3. All four phases are in one pull request (#282), at David's request.
