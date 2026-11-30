# Writing READMEs and documentation

Use [the writing style guide](writing-style.md) for voice, terminology and sentence structure. Use this guide to choose what a README or documentation page covers and to check it against the version it describes. Keep conditions and examples together when readers need both to follow an instruction.

## README guidelines

The README should let a new reader identify the project, decide whether it fits their immediate need, and complete a first use.

### Include

- The project name and one or two sentences stating what it does and where it is used.
- Prerequisites and compatibility constraints needed for the initial example.
- The installation command for the usual supported setup.
- One minimal working example, including required imports, setup, and how to run it where applicable.
- A brief statement of the expected result when it would otherwise be unclear.
- Limitations that would affect adoption or prevent the example from working.
- Direct links to further documentation, help, contribution instructions, and the licence as applicable.

### Keep the scope small

- Choose one usual route to first use. Link to alternative environments and advanced configurations.
- Put API inventories, option tables, grammar details, architecture, design decisions, testing strategy, benchmarks, and release procedures in dedicated documentation.
- Keep contributor setup separate from user installation. For a project primarily used from source, include the necessary build and run steps.
- Include a package list only when readers need it to choose what to install. Explain package internals elsewhere.
- Retain essential warnings beside the affected command or example. Moving detail must not conceal a restriction that changes whether someone can use the project.
- Use descriptive links to specific pages. Avoid duplicating detailed documentation in the README or hiding it in large expandable sections.
- Do not add sections to fill a template. Omit promotional introductions, exhaustive feature lists, and closing pitches.

A typical order is: description, installation, first example, essential limitations, further links. Adjust it when a prerequisite or limitation must be understood earlier.

### README review

Check that a new user can identify the project and run the example without guessing missing steps. For every additional paragraph, ask whether it helps them choose, install, or start using it. Move useful detail that serves a later need to documentation and link it.

## Documentation guidelines

Documentation should answer specific questions fully. Keep the prose concise, but allow enough space for the subject.

### Use Diataxis where it helps

Diataxis distinguishes four reader needs. Use them to decide what a page should do:

| Kind | Reader need | Content |
| --- | --- | --- |
| Tutorial | Learn through practice | A guided exercise with an achievable result |
| How-to guide | Complete a task | Prerequisites, steps, and a success check |
| Reference | Look up facts | Interfaces, defaults, constraints, and behaviour |
| Explanation | Understand the design | Concepts, reasons, alternatives, and consequences |

This distinction comes from the [Diataxis introduction](https://diataxis.fr/start-here/).

For these guidelines, treat the README as an entry point. Its quick start may be a short how-to guide or a tutorial, depending on whether it supports a task or teaches through an exercise. It can also contain brief reference facts and links. The filename does not determine the category.

Apply the categories only as useful content emerges. A small repository may need a few named Markdown files. Do not create empty categories, a documentation site, or a tutorial without a reader need. This follows [Diataxis guidance on applying the framework](https://diataxis.fr/how-to-use-diataxis/).

### Write each page for its purpose

- Choose a primary question or task and make the title specific. State prerequisites or scope near the start when needed.
- In tutorials, provide a reliable sequence and observable results. Keep choices limited while the reader learns.
- In how-to guides, include the steps and decisions needed for the task. Link to background that is not needed to carry it out.
- In reference, document exact names, types, defaults, return values, errors, and constraints as applicable. Use consistent organisation so readers can locate individual facts.
- In explanations, show why the behaviour or design exists. Support tradeoffs with concrete examples, tests, measurements, or source references. Distinguish recorded decisions from inferred reasons.
- Keep necessary context beside the instruction or fact it qualifies. Split a page when it serves a separate need, not merely because it is long.
- Document limitations and failure cases where readers will encounter them. Troubleshooting should connect a symptom to a diagnosis and a corrective action.
- Maintain one authoritative description of each detailed subject. Link to it from related pages; repeat small prerequisites when that makes a procedure usable on its own.
- Describe current behaviour. Keep plans and historical changes in their appropriate records unless they are necessary to understand current use.

### Documentation review

Verify commands, examples, links, and technical claims against the relevant version. Ensure examples include the context needed to run them. Check that deleting prose has not removed a condition, explanation, or failure case the reader needs. Remove repetition and unsupported certainty.
