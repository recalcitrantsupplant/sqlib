# Design: WebMCP page tools and the agent highlight

**Status: proposed, unbuilt.** This page plans WebMCP support in `packages/web`.
It names the tools, the code each tool calls, the highlight overlay and the
order of work. Nothing on this page is implemented.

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
3. 105 tools is far above the count this plan targets.

Page tools act on what is on the screen. There are two groups:

- **Screen tools** change the page: open a record, set draft text, add a node
  on the canvas, run, save. Each one calls code that the web app already has.
  These tools are the reason to add WebMCP.
- **Read tools** fetch records that are not on the screen, such as a list of
  queries or a backend. These reuse the catalogue entries one to one.
  `buildRequest` returns a method and URL, and the page sends it with
  `authorizedFetch`. Only entries with `readOnly: true` are exposed.

No page tool deletes a record. An agent that must delete uses the MCP
connector.

```mermaid
flowchart LR
  agent[Agent in ChatGPT desktop] -- calls tool --> page[sqlib page]
  page -- screen tools --> state[Drafts, canvas state, router, commands]
  page -- read tools --> catalogue[Catalogue buildRequest]
  catalogue -- authorizedFetch --> api[sqlib API]
  state -- Save command --> api
  page -- toolactivated --> overlay[Highlight overlay]
```

## What each screen tool calls

The command registry (`useCommandRegistry.ts`) holds 10 commands today, such as
`query.run` and `query.save`. It covers Run and Save. It does not cover edits,
so the screen tools call four existing layers:

| Layer | File | Used for |
| --- | --- | --- |
| Router | `lib/sectionRoutes.ts` | Open a section, record or version |
| Drafts | `composables/useCallableDrafts.ts`, `useEntityDraft.ts` | Text, name, description, tags, backend |
| Canvas | `composables/queryGroupCommands.ts` | Add a step, connect, map variables, delete a node or edge |
| Commands | `composables/useCommandRegistry.ts` | Run, Save, Format |

`queryGroupCommands.ts` is pure and returns `{ state, diagnostics }`. A canvas
tool returns the diagnostics to the agent, so a failed connect is an error the
agent can read.

The screen description reuses `lib/assistantScreenContext.ts`, which the
in-app assistant already builds: screen, library, open record, draft body and
last error.

## The tools

Names follow the catalogue style: `area.verb`. A tool registers when its screen
mounts and is removed when the screen unmounts, the same scoping that
`useCommand` uses.

### Always registered

| Tool | Does | Calls | Annotations |
| --- | --- | --- | --- |
| `screen.get` | Return the screen, library, open record, draft state and last error | `buildScreenContext` | read only, untrusted content |
| `screen.open` | Open a section, record or version | router | |
| `library.search` | Find records by name, tag or type in the active library | library inventory store | read only, untrusted content |
| `records.get` | Read a saved record or version that is not open | catalogue `*.get`, `*.getVersion` | read only, untrusted content |
| `backends.list` | List backends | catalogue `backends.list` | read only |
| `query.new` | Open a new scratch query with a name and text | drafts | |
| `group.new` | Open a new scratch query group | drafts | |

### While a query is open

| Tool | Does | Calls | Annotations |
| --- | --- | --- | --- |
| `query.setText` | Replace the draft text | drafts | |
| `query.editText` | Replace one exact string in the draft text | drafts | |
| `query.setDetails` | Set name, description, tags or default backend | drafts | |
| `query.setArguments` | Fill the arguments panel | argument set drafts | |
| `query.run` | Run the draft and return a capped result summary | command `query.run` | untrusted content |
| `query.save` | Save the draft as a new version | command `query.save` | consequential |
| `query.discard` | Discard the draft | drafts | consequential |

`query.editText` fails when the string is absent or occurs more than once. That
rule matches the edit tools agents already know, and it stops an edit landing in
the wrong place.

### While a query group is open

| Tool | Does | Calls | Annotations |
| --- | --- | --- | --- |
| `group.getGraph` | Return nodes, edges, ports and diagnostics | graph state | read only |
| `group.addStep` | Add a node for a query version | `addStep`, `assignQueryVersion` | |
| `group.connect` | Connect two ports, with flow type and variable mappings | `connectNodes`, `setEdgeFlowType`, `setEdgeVariableMappings` | |
| `group.remove` | Delete a node or an edge | `deleteNode`, `deleteEdge` | |
| `group.applyTemplate` | Apply a canvas template | `applyTemplate` | |
| `group.run` | Run the group | command `queryGroup.run` | untrusted content |
| `group.save` | Save as a new version | command `queryGroup.save` | consequential |

### Later

Rule sets, argument sets, the notebook and data graphs follow the query
pattern: set text, run, save. They are phase 4.

### Tool count

The count at any time is 7 global tools plus the tools of the open screen. That
is 14 on a query screen and 14 on a group screen. The plan keeps the total under
20.

### Results and untrusted text

A run returns at most 50 rows and the total row count, because the user already
sees the full table. Every tool that returns user-typed text (names, query
bodies, backend errors) sets `untrustedContentHint`. The same rule is in
`api/src/assistant/screen-context.ts`: the text is data.

## The agent highlight

When a tool acts on the screen, the page marks where. The overlay draws a ring
on the target element, a short pulse, and the tool's `title` next to it. It
scrolls the target into view first. In a code editor it marks the changed
lines for 2 s.

```mermaid
sequenceDiagram
  participant A as Agent
  participant T as Page tool
  participant O as Overlay
  participant S as Screen
  A->>T: execute(input)
  T->>O: show(target, title)
  O->>S: scroll into view, ring, pulse
  T->>S: change state
  T-->>A: result
  O->>S: fade after 1.5 s
```

Design:

- **Target.** Each tool names a target by a `data-agent-target` attribute, such
  as `run-button`, `editor`, `details-name` or `canvas-node:<id>`. The
  attribute goes on each element that a tool names.
- **Pace.** The tool waits 400 ms between the highlight and the change, so the
  user can follow. The wait is a setting, with 0 for no wait.
- **Toggle.** One command, `view.agentHighlight`, in the View group of the
  command palette and in the account menu. The choice is kept in
  `localStorage`. The default is on.
- **Motion.** With `prefers-reduced-motion`, the overlay shows the ring with no
  pulse and no scroll animation.
- **On-screen text.** The label is the tool title only, such as "Run query".
  It follows the rules in `CLAUDE.md` for on-screen text.
- **Activity pill.** While an agent call runs, a small pill in the header
  shows the tool title. ChatGPT shows its own list of calls, so the app keeps no
  history.

The overlay listens to the tool wrapper, which calls `show` before it changes
state. The `toolactivated` event is a second source for tools the page did not
wrap. I have not checked when browsers fire it.

## Code layout

| Path | Contents |
| --- | --- |
| `packages/types/src/featureFlags.ts` | New flag `webmcp`, env `FEATURE_WEBMCP`, default off |
| `packages/web/src/lib/webmcp/modelContext.ts` | Feature detect `document.modelContext`. Return null when absent. |
| `packages/web/src/lib/webmcp/defineTool.ts` | Wrapper: validate input, show highlight, wait, run, map errors |
| `packages/web/src/composables/useWebMcpTool.ts` | Register in `setup`, abort on unmount |
| `packages/web/src/lib/webmcp/catalogueTools.ts` | Read tools built from `packages/tools` entries |
| `packages/web/src/plugins/webmcp.client.ts` | Global tools, when the flag is on and the API exists |
| `packages/web/src/components/AgentHighlight.vue` | The overlay, mounted once in `app.vue` |
| Screen components | `useWebMcpTool` calls and `data-agent-target` attributes |

The static Rail demo runs the API in the browser (#275). The tools call the
same client there, so they work in that demo with no extra code. I have not
tested this.

## Tests

1. Unit tests (Vitest) for each tool's execute function, with the stores
   mocked. Canvas tools reuse the invariant checks of `queryGroupCommands.ts`.
2. Playwright tests with a fake `document.modelContext` injected by
   `addInitScript`. The fake records registrations, so a test can assert which
   tools exist on each screen, call one and check the screen.
3. A manual check in ChatGPT desktop for each phase: build a query, run it,
   save it, then build a two-step group. Record the result in the pull request.

## Phases

1. Flag, detection, wrapper, `useWebMcpTool`, the overlay and toggle, and the
   global tools. Tests 1 and 2.
2. Query screen tools and their targets.
3. Query group tools and their targets.
4. Rule sets, argument sets, notebook and data graphs.

Each phase is one pull request.

## Open questions for David

1. Must `query.save` and `group.save` ask the user in the page before they
   save? ChatGPT asks before some actions, but its help page does not say
   which. The spec has no in-page confirmation call. My proposal is no page
   prompt in phase 1, and a decision after the manual test.
2. Is the highlight on by default? My proposal is on, because the flag is off
   by default and a user who turns WebMCP on wants to see it.
