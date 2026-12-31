---
name: mdb
description: Show a markdown document to the user in a terminal pane next to the conversation, rendered like a GitHub README with real fonts, images, and Mermaid diagrams. Use it to show a plan, spec, README, design doc, or any markdown file you wrote or want the user to read, instead of pasting long markdown into the chat. Also use it when the user asks you to read, address, or answer their comments on a document.
---

`mdb` is a markdown viewer that runs in the terminal. From your shell, it opens in a
new pane beside the user, so they can read the document while they talk to you.

## Show a document

```sh
mdb docs/plan.md
```

Your shell has no terminal, so mdb opens a pane to the right of the user's pane.
If this terminal tab already shows mdb, mdb opens the file in a new tab in that pane
instead of opening a new pane. If a tab there already shows the file, mdb goes to that
tab. Other agents in the same terminal tab can use the same pane, and each document keeps
its own tab. A folder opens its file list in a new tab in that pane.

Point the user at a section:

```sh
mdb docs/plan.md --heading "Open questions"
```

`--heading` matches the heading text without regard to case, or a heading id such as
`open-questions`. If no heading matches, mdb opens the top of the document and its status
line says "no heading matches". When mdb uses an existing pane, or opens a new pane for stdin,
the command also prints a warning; when it opens a new pane for a file, it does not.

Other options:

- `--split down` (or `left`, `up`) chooses where the new pane goes. The default is `right`.
- `--size 0.4` sets the size of a new pane, as a fraction of the current pane.
- `--new` opens a new pane even if the tab already shows mdb.
- `--replace` shows the file in the pane's current tab, not a new tab. Use it only when
  the new document replaces the one on screen.
- `--fps <n>`, `--frames shared|file|inline`, and `--present full|patched|animation` change how mdb draws. Use them only when the user
  asks.
- `mdb <folder>` opens the file list for a folder, where the user can search the markdown files.

mdb reloads the document when the file changes, also in a tab that the user does not see. After
you edit a file that mdb shows, you do not need to run mdb again. If you run mdb again for a file
that is open, mdb goes to its tab and does not open a copy; add `--heading` to point at the
section that you changed.

The user can click a task list box (`- [ ]`) in a document from a file. mdb then changes that box
in the file: `[ ]` becomes `[x]`, or `[x]` becomes `[ ]`. Read the file again before you edit it.

The command prints what it did: `opened … in a new pane`, `opened … in a tab in the mdb pane`,
`switched to … in the mdb pane`, `showing … in the mdb pane`, or `updated … in the mdb pane`.

If the user does not look at the terminal, a new pane can wait before mdb starts. Then the
command prints `opened … in a new pane (…); mdb starts when the terminal shows the pane`. This
is not an error. With stdin, the command waits until mdb starts. A later command for the same
terminal tab prints `will open … in the new mdb pane when the terminal shows it`: the new pane
keeps the document, and opens it when mdb starts. This is not an error.

A tab shows the title of its document: the frontmatter `title`, else the first `# heading`, else
the file name. Give each document that you write a clear title, so that the user can tell the
tabs apart.

## Show markdown without a file

Pipe markdown into `mdb -`. mdb reads stdin until it ends. If it has not ended after 2 seconds,
mdb writes `mdb: reading stdin until it ends`. mdb makes no document file, and the text is gone when the user closes the
tab. Relative links and images start from your current folder.

```sh
gh pr view 1 --json body -q .body | mdb -
```

To keep a running summary of your work, give it a title. After each step, pipe the full summary
again:

```sh
cat <<'MD' | mdb --title "Work summary"
# Work summary

- Added the parser.
- Next: the tests.
MD
```

A pipe with the same title updates that tab in place, with its scroll position kept. mdb does
not switch to the tab. If the user does not see the tab, it gets a dot. Add `--heading` to bring the tab to the front at a
section. Use one title for one document.

A bare `mdb` with no file or folder reads a pipe on stdin. Do not run it with other text on
stdin.

## Address the comments of the user

The user can comment on a passage of a document in mdb. When the user asks you to address,
answer, or review their comments, run:

```sh
mdb comments
```

It shows the comments that wait for you, for the documents in the current folder and below. Add a
file or a folder to see only its comments. Add `--all` to also see the comments that you answered,
the resolved ones, and the comments of documents that are gone.

```
docs/plan.md
  k7f2.1  line 42  "migrate all users at once"
    user: Why not in stages? What's the rollback?

1 thread waits for you.
Also: /Users/me/.claude/plans/x.md has 1 thread that waits for you.
```

- `line 42` is the place of the passage in the file as it is now. `outdated` tells that the
  passage changed after the user made the comment. The user still sees your answer there.
- `Also:` names documents outside the folder. If the user talks about one of them, run
  `mdb comments <file>`.
- If the comment is a question, answer it, and leave it open. The user decides if the answer is
  enough:

  ```sh
  mdb comments reply k7f2.1 "The old schema cannot take writes after the migration starts."
  ```

- If the comment asks for a change, edit the file. Then resolve the comment, and say in one or two
  sentences what you changed:

  ```sh
  mdb comments resolve k7f2.1 --reply "Now in three stages. See Rollout."
  ```

- If the comment has a question and also asks for a change, do both, and use `reply`. The comment
  stays open for the user.
- The user sees plain text: markdown does not render in an answer. New lines stay.
- Use the full id, with its number. The number tells which messages you read, and it goes up with
  each message, also with yours. If the user added a
  message after that, the command changes nothing, shows the new messages, and gives the new id.
- Put the text in single quotes if it has a `$` or a backtick. For a long text, use `-` and give
  the text on stdin.

The user sees your answers in mdb, under the passage. Do not repeat them in the chat: say in one
line what you did. These commands work when mdb is not open, and do not open a pane.

## When to use it

- You wrote or changed a document that the user should read: a plan, a spec, release notes.
- The user asks to see a markdown file, or a document has diagrams, tables, or images that do
  not read well as text.

Do not use it for short answers. Tell the user in one line what you opened, for example
"I opened the plan in mdb, at Open questions."

## Diagrams

mdb draws Mermaid diagrams in the colors of the terminal. To make a part of a flowchart
easy to see, give it a style:

```mermaid
flowchart LR
  A[Request] --> B[Cache] --> C[Database]
  classDef focus stroke-width:3px,font-weight:bold
  classDef risk fill:#e45756,color:#fff
  class B focus
  class C risk
  linkStyle 1 stroke:#e45756,stroke-width:2px
```

- Use `style`, `classDef` with `class`, and `linkStyle`.
- Use `style` and `linkStyle` only in `flowchart` (or `graph`) diagrams. State, class, entity
  relationship, block, and requirement diagrams also accept `classDef`. Other diagram types,
  such as `sequenceDiagram`, do not accept these lines, and mdb shows an error instead of the
  diagram.
- When a color has a meaning, add a legend. Write one comment line for each color in the
  diagram: `%% legend: risk = Can fail`. The name before `=` is a `classDef` class, or a color
  such as `#e45756` for a `linkStyle` line or a `rect` in a sequence diagram. mdb shows the
  legend below the diagram. Other tools, such as GitHub, do not show it.
- Charts, such as `pie`, get their colors from mdb. You cannot change these colors.
- Do not use `%%{init}%%`. mdb ignores it.
- Use color only to show what is important, for example the changed part, the risk, or the
  path that you talk about. Do not color all nodes.
- The user's terminal can have a dark or a light background. When you set `fill`, also set
  `color`, so that the text is easy to read.

## If it fails

- `cannot open panes`: the terminal cannot be scripted. Ask the user to run the `mdb` command
  themselves.
- `did not start in it`: the new pane opened, but mdb did not start in it. Ask the user what
  the new pane shows.
- `the mdb daemon did not start`: tell the user, and give the log file in the message. If the
  message says that Electron is missing, the user must install mdb again.
- `no terminal to show mdb in`: ask the user to run the `mdb` command themselves.
- `the mdb daemon stopped`, `the mdb daemon stopped 3 times in 60s`, `the mdb daemon stopped
  10 times in 60s before it showed the pane`, or `the mdb daemon moved 5 times in 60s`: one background process shows all mdb panes. Its log is
  `~/.local/state/mdb/daemon.log`. Do not stop this process yourself: it shows the panes of
  other sessions too.

Run `mdb --help` for the full list of options. Run `mdb version` to see which version of
mdb is installed.
