# Instructions for agents

## Documentation and other prose

Write documentation, READMEs, commit messages, pull requests and code comments
to [docs/writing-style.md](docs/writing-style.md).

## Where the hosted demos run

The hosted demo instances are deployed from the `sqlib-demo` repository, not
from this one.

| Instance | Host |
| --- | --- |
| SRL | AWS: the API on ECS Fargate in `ap-southeast-2`, the web app on S3 and CloudFront |
| main | Cloudflare: the API as a Worker container, the web app as a static Worker |

No demo instance runs on Azure. The Bicep files in `infrastructure/` and the
Azure sections of `docs/guides/deploying.md` are an example for operators.
They do not describe a hosted demo.

## On-screen text in the web app and in mocks

These rules apply to every screen in `packages/web` and to every mock or
design page you make for it.

The design must explain itself. Do not put notes on the screen that explain
the screen.

Do not show:

- Sentences that explain what a control, badge or state means
  ("X marks Y", "This moves now because you hold...").
- Server internals: environment variable names, API routes, HTTP status
  codes, response headers, grant or mode names, entity or field names from
  the code.
- Design rationale, or notes on what a later phase will change.
- Reassurance or filler ("Nothing changes yet", "You can change this later").

Make the meaning clear with design instead:

- A short, exact label or button text ("Move prod to v4", "Delete prod").
- Placement and grouping, an icon, a pill, a colour for state.
- A control that is hidden or disabled when the user cannot use it.

When the design still cannot make something clear, add a tooltip. Use the
`title` attribute, as the rest of the app does. Keep it to one short
sentence.

Text that is allowed on the screen:

- Labels, values and data (names, versions, dates, who did what).
- An error that says what went wrong and the one action that fixes it.
- Before an action that cannot be undone, a short list of its effects in
  the user's terms ("2 published tools stop working").
- An empty state: one line that names what is missing, and the button that
  adds it.

Put explanation and rationale in the design document or the pull request,
next to the mock. Never put it inside the mocked screen.

## Building a screen in the web app

These rules apply when you add a screen to `packages/web`, or add a panel or
control to an existing one.

Before you build, name the existing screen closest to the new one. Match
its patterns:

- Inspector tabs, their names and their order.
- Control widths. A version select is as narrow as on other screens: use
  `var(--grid-3)`, as the ETL template picker and the Page size field do.
- Copy feedback. `CopyButton` shows a check on the button. Copying an
  entity ID shows a toast.
- Label style.

List each difference from that screen in the pull request, with its reason.

Follow these rules on every screen:

- Inspector tabs have fixed names. Details is the first tab. A tab that
  shows the selected item is named for its content ("Configuration"). Its
  name does not change with the selection.
- Where a screen refers to a query, it shows the query text. Use `CodePeek`.
- A label or tooltip names the thing that a value sets. Write "Property IRI"
  and "Value", not "IRI" and "Kind". Write "Max page size", not "Max".
- "Optional" or "Required" says which thing is optional or required. For
  example, write "The query need not declare this", not "Optional" next to a
  value that every request has.
- Required and optional items look different. Use colour, not only text.
- Lists of short items, such as variable names, go in two columns when the
  panel is wide enough. They stack when it is narrow.
- A line number points to the line that gives a name its role: the SELECT
  clause for an output, and the `VALUES` clause for an input.
- Before you add or remove a feature that a standard defines, such as an OGC
  API route, read the standard. Cite the requirement in the pull request.

Before you ask for a review, take a screenshot of each state of the screen:
each selection, the empty states, and a narrow panel. Check the screenshots
against these rules. Then send the reviewer all of the screenshots together.

## Comments in query and rule text

These rules apply to the text of every seeded or example query, rule set,
ETL template and notebook cell that a user can open.

Do not write comments in the query or rule text. A comment that restates the
name or description, or explains what the text plainly does, adds reading
load.

- Put what the item does, and why, in its name and description.
- When a comment carries a fact that the description lacks, merge that fact
  into the description and delete the comment. Do not append the comment
  as is: keep one statement of each fact.
- Keep a comment only when the text cannot be read without it, such as a
  label on the positional arguments of a property function.

Conformance files copied from upstream (the W3C and SRL test suites) keep
their comments.
