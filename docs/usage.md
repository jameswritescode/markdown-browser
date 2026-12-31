# mdb usage guide

## File list

When you start `mdb` or `mdb <folder>`, mdb shows a list of the markdown files in the folder and its subfolders.

The list stays up to date. When you add, rename, or delete a markdown file in the folder, the list changes. mdb also reads the folder again each time that you go back to the list.

Each row shows:

- The document title. This is the `title` value in the frontmatter. If there is no `title` value, mdb uses the first level-1 heading. If the document has no level-1 heading, mdb uses the file name.
- The path from the folder.
- The time of the last change.

mdb shows files with the extensions `.md`, `.markdown`, and `.mdx`.

mdb does not show these files:

- Files and folders with a name that starts with a dot (`.`).
- Files in `node_modules` folders.
- Files that a `.gitignore` file excludes.
- Files in the `Library` folder of your home folder.

mdb shows a maximum of 5,000 files. If a folder has more files, the status line shows "showing first 5,000 docs".

### Filter the list

Type text to filter the list. mdb compares the text to the title and the path of each file. The letters do not have to be adjacent. For example, `gst` finds `guide/setup.md`. The matching letters are highlighted.

### Search the text

Press `/` when the filter is empty. Then type text. mdb finds the text in the documents and shows the line with the text. mdb shows a maximum of 3 results for each file.

Press `enter` to open the document. mdb highlights the text that you searched for. Press `n` and `N` to go to the other matches.

Press `esc` to clear the text. Press `esc` again to go back to the filter.

## Document

mdb shows the document like the GitHub page for a README file. mdb uses the colors of your terminal.

mdb shows these items:

- Headings, lists, tables, quotes, and links.
- Task lists. Click a box to tick it. Refer to [Task lists](#task-lists).
- Footnotes.
- Alerts, for example `> [!NOTE]` and `> [!WARNING]`.
- Code blocks with syntax colors.
- Images. mdb finds a relative image path from the folder of the document.
- Mermaid diagrams in ` ```mermaid ` code blocks.
- YAML frontmatter. Refer to [Frontmatter](#frontmatter).

mdb does not run scripts in documents.

### Frontmatter

Frontmatter is YAML at the start of a document, between two `---` lines:

```markdown
---
title: Release notes
tags: [markdown, terminal]
---
```

mdb shows the frontmatter as a list of properties at the top of the document. A list value, for example `tags`, shows as a set of labels. The frontmatter is not in the outline.

If the YAML has an error, mdb shows the frontmatter text as a code block.

mdb supports only YAML frontmatter. It does not support TOML frontmatter (`+++`).

### Status line

The status line is at the bottom of the document. It shows the path of the document and how far you scrolled. It also shows the keys that you can use. When mdb has two or more tabs, the status line also shows the position of the tab, for example `2 of 3`.

### Find text in the document

1. Press `/`. A text field opens in the status line.
2. Type the text. mdb highlights all the matches and goes to the first match below the top of the page. The status line shows the number of matches.
3. Press `enter` to close the text field. The highlights stay.
4. Press `n` to go to the next match. Press `N` to go to the previous match.
5. Press `esc` to remove the highlights.

If you press `esc` while you type, mdb closes the text field and removes the highlights.

mdb does not find text that crosses formatting, for example text that is part bold and part not bold.

When you open a document from a text search in the file list, mdb highlights the text that you searched for.

### Outline

The outline is hidden when mdb starts. Press `ctrl+b` to show or hide the outline. mdb keeps your choice when you open a different document.

The outline is on the left side. It shows the level-1, level-2, and level-3 headings. The outline highlights the section that you read. Click a heading in the outline to go to that section.

In herdr, `ctrl+b` is the prefix key, and herdr does not send it to mdb. To use the outline in herdr, set a different prefix in `~/.config/herdr/config.toml`, for example:

```toml
[keys]
prefix = "ctrl+a"
```

### Links

| Link                                          | Result                                         |
| --------------------------------------------- | ---------------------------------------------- |
| A link to a heading (`#name`)                 | mdb goes to the heading.                       |
| A link to a markdown file                     | mdb opens the file. Press `ctrl+[` to go back. |
| A link to a markdown file that does not exist | mdb shows "Not found" next to the link.        |
| A link to a different local file              | Finder shows the file. mdb does not open it.   |
| A web link                                    | Your default browser opens the link.           |

In Rex, the browser of the computer that you use opens a web link. This is also true when mdb runs on a different computer, such as a server. For this, Remote Control must be on in the Rex app.

A Linux computer with no display cannot open a browser. If mdb cannot open a web link, it copies the link address to the clipboard, and shows a note next to the link. If Rex gives a cause, the note shows it.

### Task lists

mdb is not an editor, but you can tick the boxes of a task list. Click a box to tick it. Click it again to clear it. mdb changes only that box in the file: `[ ]` becomes `[x]`, or `[x]` becomes `[ ]`. This is the only change that mdb makes to your files.

If the file changed after mdb showed it, mdb does not change the box. mdb shows `The file changed. Try again.` next to the task, and then shows the new text of the file. Click the box again.

If mdb cannot write to the file, it shows `Cannot write to the file.`

You cannot tick a box in a document from stdin, because that document has no file. You also cannot tick a box in a file that is not UTF-8 text. Only the mouse ticks a box. There is no key for it.

### Comments

You can comment on a document while you read it, and then ask your agent to address the comments. The answers show in mdb, under the text that you commented on. mdb does not change the document.

1. Select text with the mouse.
2. Press `c`, or right-click and click **Comment**. A box opens over the document, under the text, with an arrow to it.
3. Type the comment. Press `shift+enter` for a new line.
4. Press `enter` to save the comment. It stays open, and the keys of the document work again. Press `esc` to close it. The text keeps a highlight.
5. When you have made your comments, tell your agent, for example "address my comments". Refer to [Comments for the agent](#comments-for-the-agent).

To discard a comment that you did not save, press `esc` in the box. While a comment is open, the status line shows its keys.

Click a highlight to open its comment. A long comment opens at the newest message. Press `j` and `k`, or use the mouse, to scroll in it. To scroll the document while a long comment is open, use the other scroll keys, for example `d` and `u`. Then you can do these things:

- Press `enter` to write a reply. Press `enter` again to send it.
- Press `ctrl+r`, or click **Resolve**, to resolve the comment. Its highlight goes away. Do the same to open a resolved comment again. The agent sees the comment again after you write a reply.
- Click **Delete** two times to delete the comment.
- Press `esc`, click **✕**, or click next to the comment, to close it.

Move the mouse over the comment to see its id, **Resolve**, **Delete**, and **✕**. Click the id to copy it. Use the id to tell an agent about one comment, for example "answer `k7f2`".

Press `m` to go to the next comment, and `M` to go to the previous one. Comments that have no place in the document come last.

The status line shows the number of comments, for example `2 open · 1 new`. A comment is new when the agent answered or resolved it, and you did not open it since. If the agent answers in a tab that you do not see, the tab gets a dot.

Press `C`, or click the number of comments, to show or hide the comments sidebar. It is on the right side, and shows all the comments of the document, with the resolved ones. Click a comment to go to it. The sidebar marks the comment that is open. It stays when you open a different document.

If the pane is too narrow, the sidebar covers the right part of the document. Then it closes when you go to a comment, or when you press `esc`.

**If the text changes:** the comment stays with its text when the text moves. If the text itself changes, the comment shows `passage changed` and the old text, and the new text has a mark at its side. If mdb cannot find the place, the comment shows only in the sidebar, and you can answer it there. When the old text comes back, the comment goes back to it.

**Text that you did not send:** mdb keeps it as a draft when you go to a different document, close the tab, or quit. The text of a draft has a dashed line under it. Click it to continue. The drafts are also in the list. Your agent does not see drafts.

You cannot comment on a document from stdin, on a diagram, or on the frontmatter.

mdb keeps the comments in `~/.local/state/mdb/comments`, or in `$XDG_STATE_HOME/mdb/comments`. Only your user can read this folder. If you move or rename a document, its comments do not go with it.

### Changes to the file

mdb shows the changes to the document when the file changes. mdb keeps the scroll position. This also occurs in tabs that you do not see. For more information, read [Tabs](#tabs).

If you delete the file, mdb shows "This file no longer exists". Press `esc` to go back to the file list.

### Diagrams

mdb uses Pele to draw Mermaid diagrams. Pele uses the colors of your terminal. Pele ignores `%%{init}%%` theme settings in a diagram. In a flowchart, you can set the colors of nodes and lines with `style`, `classDef` and `class`, and `linkStyle`. State, class, entity relationship, block, and requirement diagrams also accept `classDef`.

To show what the colors mean, add a legend. Write one comment line for each color:

```text
flowchart LR
  %% legend: risk = Can fail
  A[Request] --> B[Database]:::risk
  classDef risk fill:#e45756,color:#fff
```

mdb shows the legend below the diagram. The name before `=` is a `classDef` class of the diagram, or a color such as `#e45756`. Use a color for a line that has a `linkStyle`, and in diagrams that have no classes, such as a sequence diagram. If the name is not a class or a color, mdb shows a message below the diagram. Other Mermaid tools ignore these comments, so they show the diagram without the legend.

If a diagram has an error, mdb shows the diagram text and the error message.

### Go back and forward

Press `ctrl+[` to go back to the previous document. Press `ctrl+]` to go forward. `cmd+[` and `cmd+]` also work if your terminal sends them to mdb. Each tab has its own history.

mdb can only see `ctrl+[` if your terminal uses the kitty keyboard protocol. Ghostty, kitty, and cmux use it. In a different terminal, `ctrl+[` is the same as `esc`, and mdb goes back to the file list.

## Tabs

One mdb can show many documents. Each document is in a tab. When mdb has two or more tabs, a bar at the top shows the tabs.

- Press `ctrl+t` to open a new tab. The new tab shows the file list of the folder of the current tab.
- Press `ctrl+w` to close the current tab. When you close the last tab, mdb stops.
- Press `ctrl+h` to go to the previous tab. Press `ctrl+l` to go to the next tab.
- Click a tab to go to it. Click ✕ on a tab to close it. Click + to open a new tab.

Each tab has its own folder, back and forward history, scroll position, and find. Press `esc` in a tab to show the file list of the folder of that tab.

A tab shows the title of its document, as the file list does. If the document has no title, the tab shows the file name. When two tabs have the same title, the tab also shows the file name, or the name of the folder if the file names are also the same. The status line shows the full path and the position of the tab, for example `plan.md · 2 of 3 · 40%`.

mdb also gives the terminal a title for the pane: `mdb · ` and the title of the document in the front tab, for example `mdb · Tabs plan`. For a file list, the title has the name of the folder. Your terminal shows the title on its tab or its pane. When mdb stops, it removes its title.

When the file of a tab that you do not see changes, mdb shows the new document in that tab and puts a dot on the tab. The dot goes away when you go to the tab.

mdb can only see `ctrl+h` and `ctrl+l` if your terminal uses the kitty keyboard protocol. Ghostty, kitty, and cmux use it. In a different terminal, `ctrl+h` can be the same as `backspace`. Click the tabs instead.

## Panes and coding agents

mdb can open in a new pane beside your current pane. Use `--split` with a direction:

```sh
mdb docs/plan.md --split right
```

Use `--size` to set the size of the new pane, for example `--size 0.4`. Some terminals, for example cmux, do not use the size.

When the output of mdb is not a terminal, mdb acts as if you gave `--split right`. This occurs when a coding agent runs mdb in its shell. Thus, the agent does not take your current pane.

### Use the pane again

With `--split`, mdb first looks for an mdb in the same terminal tab. If it finds one, it shows the document in that pane and does not open a new pane:

- If a tab in that pane already shows the document, mdb goes to that tab.
- If the current tab shows the file list, mdb shows the document in that tab.
- If not, mdb opens the document in a new tab.

For a folder, mdb opens the file list of the folder in a new tab. If a tab already shows the file list of that folder, mdb goes to that tab. With `--replace`, the current tab shows the file list.

Thus, many agents in one terminal tab can show you documents in the same pane, and they do not replace the documents of each other.

To show the document in the current tab, add `--replace`. Press `ctrl+[` in that tab to go back to the previous document.

To always open a new pane, add `--new`.

In some terminals, for example Rex, a new pane gets its size only when the terminal shows it. If you do not look at the terminal, mdb waits for that size. Then the command says `mdb starts when the terminal shows the pane`. This is not an error. If you run `mdb` again in the same terminal tab before mdb starts, the command says `will open … in the new mdb pane when the terminal shows it`. The new pane keeps the document, and opens it when mdb starts.

mdb can find an mdb that it opened in a pane. In cmux, Rex, and herdr, it can also find an mdb that you started yourself. In other terminals, mdb cannot find an mdb that you started yourself.

### Show markdown from stdin

mdb can show markdown that a different command writes. You do not need a file:

```sh
gh pr view 1 --json body -q .body | mdb -
```

- `mdb -` reads stdin until it ends. If stdin is empty, mdb writes `mdb: stdin is empty`. If stdin has not ended after 2 seconds, mdb writes `mdb: reading stdin until it ends`. If you type the text, press `ctrl+d` to end it.
- `… | mdb`, with no file or folder, also reads stdin. If no text comes in 5 seconds, mdb shows the file list.
- Relative links and images start from the current folder.
- `esc` shows the file list of the current folder.

mdb does not make a document file from the text. When you close the tab, the text is gone. For a terminal that can start mdb again, mdb keeps a copy while the pane is open: refer to [When the terminal starts again](#when-the-terminal-starts-again).

#### Give the document a title

Use `--title` to name the document:

```sh
printf '# Done\n\n- Step one\n' | mdb --title "Work summary"
```

The tab shows the title. A later pipe with the same title updates the same tab, and keeps its scroll position. mdb does not go to the tab. A tab that you do not see gets a dot. To go to the tab, add `--heading`. The command writes `mdb: updated Work summary in the mdb pane`.

Without `--title`, each pipe opens a new tab. The tab shows the title of the document, or `stdin`.

### Go to a heading

Add `--heading` to go to a heading:

```sh
mdb docs/plan.md --heading "Open questions"
```

mdb compares the text to the heading text. Upper case and lower case are the same. You can also use a heading id, for example `open-questions`. If no heading matches, mdb shows the top of the document. The status line shows "no heading matches" for 5 seconds. When mdb uses an mdb pane that is already open, or opens a new pane for stdin, the command also shows a warning.

### Comments for the agent

You can comment on a document in mdb. Then tell your agent to address the comments. The agent uses these commands. They work in each terminal, also when mdb is not open:

| Command                                      | Result                                                                                                   |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `mdb comments`                               | Shows the comments that wait for the agent, for the documents in the current folder and its subfolders.  |
| `mdb comments <file or folder>`              | Shows the same, for that file or folder.                                                                 |
| `mdb comments --all`                         | Also shows the comments that wait for you, the resolved comments, and the comments of missing documents. |
| `mdb comments reply <id> <text>`             | Adds an answer. The comment stays open.                                                                  |
| `mdb comments resolve <id> [--reply <text>]` | Adds the answer, if there is one, and resolves the comment.                                              |

A comment waits for the agent when it is open and the last message is yours.

`<id>` is the full id that `mdb comments` shows, for example `k7f2.1`. The number is how many messages the agent has read. If you added a message after that, the command changes nothing and shows the new message. Thus the agent cannot answer or resolve a comment without your last words.

If `<text>` is `-`, mdb reads the text from stdin.

If the text of the passage changed, `mdb comments` shows the comment as `outdated`, with the line or the heading where the passage was. The last lines of the output name documents outside the folder that also have comments for the agent, one line for each document.

### Terminals

| Terminal             | Panes                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| cmux                 | Yes.                                                                                                                                        |
| Ghostty 1.3 or later | Yes. The first time, macOS asks if your terminal or agent can control Ghostty. Click **Allow**.                                             |
| herdr                | Yes. The first time, pixel sets `kitty_graphics = true` in the `[experimental]` part of the herdr configuration, and reloads it.            |
| Rex                  | Yes.                                                                                                                                        |
| kitty                | Yes, when remote control is on. Add `allow_remote_control socket-only` and `listen_on unix:/tmp/kitty` to `kitty.conf`, then restart kitty. |
| tmux                 | Yes.                                                                                                                                        |
| WezTerm              | Yes.                                                                                                                                        |

mdb uses pixel to open panes. If your terminal cannot open panes, mdb shows a message and stops.

### The agent skill

Run `mdb skill install` to install the skill for Claude Code and Codex. The skill tells the agent when to use mdb and how to use it. If a skill file is already there and mdb did not write it, mdb does not change it.

In Codex, the agent must run mdb with escalated permissions. The Codex sandbox stops the commands that mdb uses to find the terminal pane.

## Copy text

1. Select text with the mouse.
2. Press `cmd+c`, or right-click and click **Copy**.

To copy a link address, right-click the link and click **Copy link address**.

To copy all of a code block, move the pointer over the block and click the copy button in its top-right corner. The button shows a check mark when the text is on the clipboard.

### Ghostty and cmd+c

By default, Ghostty uses `cmd+c` for its own copy command. Ghostty does not send the key to mdb, so `cmd+c` does nothing in mdb. The right-click menu continues to work.

To send `cmd+c` to mdb, add this line to `~/.config/ghostty/config`:

```
keybind = performable:super+c=copy_to_clipboard
```

With this line, Ghostty copies only when it has its own selection. When it has no selection, Ghostty sends `cmd+c` to mdb. Restart Ghostty or reload its configuration after you change the file.

## Background

By default, the page is transparent. Your terminal background shows behind the page.

To use the terminal background color, do one of these steps:

- Start mdb with `--solid`.
- Set the environment variable `MDB_BACKGROUND=solid`.

## Frame rate and frames

mdb draws the page as images, and sends each frame to the terminal. Three settings change how mdb does this:

| Option            | Environment variable | Values                          | Default                                |
| ----------------- | -------------------- | ------------------------------- | -------------------------------------- |
| `--fps <n>`       | `MDB_FPS`            | A number from `1` to `240`.     | The refresh rate of your display.      |
| `--frames <how>`  | `MDB_FRAMES`         | `shared`, `file`, `inline`.     | mdb asks the terminal what it can use. |
| `--present <how>` | `MDB_PRESENT`        | `full`, `patched`, `animation`. | mdb chooses for the terminal.          |

An option has priority over its environment variable.

- `shared` sends frames through shared memory. It is the fastest in most terminals.
- `file` sends frames as files.
- `inline` sends frames in the escape codes. It is the slowest in most terminals, but all terminals with graphics support it.

`--present` sets what mdb sends for a new frame:

- `full` sends the whole frame.
- `patched` sends only the parts of the frame that changed.
- `animation` sends the frame as a frame of a kitty animation. If the terminal cannot edit animation frames, mdb uses a different method.

In Rex, the default for `--fps` is `60`. More frames can make Rex lag when the Rex app connects over a network. In Rex, the default for `--frames` is `inline`, because Rex is faster with `inline` than with `shared`.

When mdb opens a new pane, it gives these settings to the mdb in the new pane.

## One process for all panes

mdb uses one background process for all the mdb panes that you open. This process is the mdb daemon. Each pane uses less memory than with its own process.

- The `mdb` command in each pane starts the daemon if it does not run.
- The daemon stops 15 seconds after you close the last mdb pane.
- After you install a new version of mdb, the next `mdb` command moves all open panes to the new version. The panes keep their tabs, their history, and the scroll position.
- If the daemon stops because of an error, the panes start it again and keep their tabs. If it stops 3 times in 60 seconds, the panes close and show an error.

To use a separate process for each pane, as in mdb 0.2, set `MDB_DAEMON=0`. A new pane that mdb opens gets this setting too. It also gets `XDG_STATE_HOME`, if you set it.

## When the terminal starts again

Some terminals can start a program again after the terminal starts again, for example after an update. These terminals use the Program Resume Protocol (OSC 7577). Rex is one of them.

In such a terminal, mdb comes back in its pane with the same tabs, the same history, and the same scroll positions. A document from stdin comes back too.

- mdb tells the terminal the command that starts mdb again: `mdb --resume <id>`. The terminal runs this command. You do not type it.
- mdb saves the tabs of each pane in `~/.local/state/mdb/resume`, or in `$XDG_STATE_HOME/mdb/resume`. Only your user can read this folder. A file in it has the text of the stdin documents of the pane.
- When you quit mdb, mdb tells the terminal to forget the command, and removes the saved tabs.
- When you close the pane, the terminal forgets the command. mdb removes the saved tabs after 30 days.
- The terminal can have rules for the commands that it runs. See [Rex](#rex).
- With `MDB_DAEMON=0`, mdb does not come back.

### Rex

Rex runs the command only when one of its trust rules names the command. Rex has no rule for mdb. Without a rule, the pane comes back with a shell, and not with mdb. Add this rule to the `init.lua` of Rex:

```lua
rex.set('resume.trust.mdb', { command = { 'mdb', '--resume', rex.match.uuid } })
```

Then run `rex config reload`. To see if Rex trusts the command of a pane, run `rex block call -b <block> program_resume_records` while mdb shows in that pane. The record must have `"trusted": true`.

## Command reference

| Command         | Result                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------- |
| `mdb`           | Shows the markdown files in the current folder.                                                         |
| `mdb <folder>`  | Shows the markdown files in `<folder>`.                                                                 |
| `mdb <file.md>` | Opens `<file.md>`.                                                                                      |
| `mdb -`         | Shows the markdown on stdin.                                                                            |
| `… \| mdb`      | Shows the markdown on stdin, if it comes in 5 seconds.                                                  |
| `mdb comments`  | Shows the comments that wait for the agent. Refer to [Comments for the agent](#comments-for-the-agent). |
| `mdb --solid`   | Uses the terminal background color. The default page is transparent.                                    |
| `mdb --help`    | Shows the usage text.                                                                                   |
| `mdb version`   | Shows the version of mdb. `mdb --version` and `mdb -v` do the same.                                     |

You can also set `MDB_BACKGROUND=solid` to use the terminal background color.

To open a folder with the name `version` or `comments`, give it as a path: `mdb ./version`.

### Options

| Option                | Result                                                             |
| --------------------- | ------------------------------------------------------------------ |
| `--heading <text>`    | Goes to the first heading that matches `<text>`.                   |
| `--title <text>`      | Names the stdin document. A later pipe with this title updates it. |
| `--split <direction>` | Opens mdb in a new pane: `right`, `left`, `down`, or `up`.         |
| `--size <fraction>`   | Sets the size of the new pane, from `0.2` to `0.95`.               |
| `--new`               | Opens a new pane, also when this terminal tab already shows mdb.   |
| `--replace`           | Shows the file in the current tab of the mdb pane, not a new tab.  |
| `--fps <n>`           | Draws at most `<n>` frames each second, from `1` to `240`.         |
| `--frames <how>`      | Sends frames to the terminal as `shared`, `file`, or `inline`.     |
| `--present <how>`     | Sends each frame as `full`, `patched`, or `animation`.             |

For more information about panes, read [Panes and coding agents](#panes-and-coding-agents). For `--fps`, `--frames`, and `--present`, read [Frame rate and frames](#frame-rate-and-frames).

## Key reference

### File list keys

| Key                        | Action                                                                   |
| -------------------------- | ------------------------------------------------------------------------ |
| Type text                  | Filter the list by file name and title.                                  |
| `/`                        | Search the text in the documents. Use this key when the filter is empty. |
| `↓` `↑`, `ctrl+j` `ctrl+k` | Move the selection. You can also use `ctrl+n` and `ctrl+p`.              |
| `pagedown` `pageup`        | Move the selection 10 rows.                                              |
| `enter`                    | Open the selected document.                                              |
| `esc`                      | Clear the filter. In text search, go back to the filter.                 |
| `ctrl+c`, `ctrl+q`         | Quit.                                                                    |

### Tab keys

These keys work in the file list and in a document.

| Key                | Action                                                               |
| ------------------ | -------------------------------------------------------------------- |
| `ctrl+t`           | Open a new tab. The new tab shows the file list.                     |
| `ctrl+w`           | Close the tab. When you close the last tab, mdb stops.               |
| `ctrl+h`, `ctrl+l` | Go to the previous or the next tab.                                  |
| `ctrl+0`           | Set the zoom of the page for the display that has the mouse pointer. |

If the page is too large or too small, for example on a second monitor, move the mouse pointer to the pane and press `ctrl+0`. On a computer with no display, such as a Linux server, mdb cannot see your display. There, mdb finds the scale of your display from the size of the terminal cells, when it starts and when you press `ctrl+0`. mdb can only see `ctrl+0` if your terminal uses the kitty keyboard protocol.

### Document keys

| Key                    | Action                                                                           |
| ---------------------- | -------------------------------------------------------------------------------- |
| `esc`                  | Go back to the file list.                                                        |
| `j` `k`, `↓` `↑`       | Scroll down or up. In a long comment that is open, scroll its messages.          |
| `/`                    | Find text in the document.                                                       |
| `n`, `N`               | Go to the next or the previous match.                                            |
| `d`, `u`               | Scroll half a page down or up.                                                   |
| `space`, `shift+space` | Scroll one page down or up.                                                      |
| `g`, `G`               | Go to the top or the bottom.                                                     |
| `ctrl+[`, `ctrl+]`     | Go back or forward after you follow a link.                                      |
| `ctrl+b`               | Show or hide the outline.                                                        |
| `c`                    | Comment on the selected text. Refer to [Comments](#comments).                    |
| `m`, `M`               | Go to the next or the previous comment.                                          |
| `C`                    | Show or hide the comments sidebar.                                               |
| `ctrl+r`               | Resolve the comment that is open, or open it again.                              |
| `cmd+c`                | Copy the selected text. In Ghostty, read [Ghostty and cmd+c](#ghostty-and-cmdc). |
| Click a task box       | Tick or clear the task in the file. Refer to [Task lists](#task-lists).          |
| Right-click            | Open the menu, to copy or to comment.                                            |
| `ctrl+c`, `ctrl+q`     | Quit.                                                                            |

## Troubleshooting

### mdb says that the terminal has no graphics support

Your terminal does not support the kitty graphics protocol. Use a terminal that supports it, for example Ghostty, kitty, or cmux.

### macOS shows "Electron is damaged"

pnpm copied Electron from its cache without the correct links. Do these steps:

1. Click **Cancel**. Do not move Electron to the Trash.
2. Remove mdb:

   ```sh
   pnpm rm -g mdb
   ```

3. Install mdb again with the `--config.side-effects-cache=false` option. The full command is in [Install](../README.md#install).

### mdb says that the mdb daemon did not start

Read the log that the message gives. If the message says that Electron is missing, install mdb again. The full command is in [Install](../README.md#install).

### mdb stops

The mdb daemon writes a log to `~/.local/state/mdb/daemon.log`. When a new daemon starts and the log is larger than 1 MB, mdb moves the log to `daemon.log.1`, and starts a new log. With `MDB_DAEMON=0`, mdb writes a log to `~/.local/state/pixel/logs/mdb.stderr.log`. Read the log to find the cause.
