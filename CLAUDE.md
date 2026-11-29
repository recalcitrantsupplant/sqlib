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

## Checks before you show a screen

Do these checks before you show a new or changed screen in `packages/web`,
or a mock of one.

1. Name the existing screen that is closest to the new one. Use its
   patterns: inspector tabs, control widths, line links, copy feedback and
   label style. List each difference, and its reason, in the pull request.
2. Give each tab and section a fixed name. The name does not change when
   the selection changes.
3. Read each label and tooltip for a second meaning. Name what the value
   applies to: "Max page size", "Property IRI". A tooltip that says
   "Optional" says what can be left out, and what happens then.
4. Show each state with design: present or missing, required or optional,
   input or output. Use an icon, a font weight, a colour or a group.
5. Where the screen shows names or settings read from a query, show the
   query text too. Link each name to the line that declares or returns it.
6. Show the data a query returns only when the user asks for it, with a
   Run button. Show when it ran.
7. Put short items, such as variable names, in columns when the panel has
   room. Make a control for a short value, such as a version, narrow.
8. Before you add or remove a feature that a standard defines, read the
   standard. Give the section in the pull request.
9. Take a screenshot of each state of the screen: each selection, the
   empty states and a narrow panel. Check each screenshot against this
   list. Send the screenshots to the reviewer together, in one round.
10. Run the whole `packages/web` unit suite (`pnpm vitest run` in
    `packages/web`) before you push. Tests such as `styledClasses` and
    `designSystem` check the CSS of every component.

## One owner for each pull request

The session that opened a pull request makes every change to its branch.
Another session that sees feedback on that work, such as a session that
serves a local demo, sends the feedback to the owner. It does not change
the branch or make its own copy of the change.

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
