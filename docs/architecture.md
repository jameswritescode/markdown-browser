# mdb architecture

This document tells you how mdb works. Read it before you change the code.

## Overview

mdb is an Electron app that draws into a terminal. It does not open a window. The [pixel](https://github.com/zenbu-labs/terminal-browser/tree/main/pixel) library runs Electron, draws each frame of the app as pixels, and sends the pixels to the terminal with the kitty graphics protocol. pixel also sends the keys and the mouse events from the terminal to the app.

The app has one web page. The page shows the tab bar, the file list (the "finder"), and the documents (the "reader"). The Electron main process reads the files, makes the HTML, and watches the files. The `mdb` command starts mdb, or sends a document to an mdb that is open.

mdb has three parts. Each part runs in a different process:

| Part         | Folder     | Process                                     | Job                                                                                  |
| ------------ | ---------- | ------------------------------------------- | ------------------------------------------------------------------------------------ |
| CLI          | `src/cli`  | Node, for each `mdb` command                | Reads the arguments. Starts mdb here, opens a pane, or sends the document to an mdb. |
| Main process | `src/main` | Electron main process, started by pixel     | Reads and renders files, watches files, serves the control socket, shows the menu.   |
| Page         | `src/page` | Electron renderer, a WebView in the main UI | Shows the tabs, the finder, and the reader. Handles the keys.                        |

Two folders hold code for more than one part:

- `src/core` holds logic that does not use Electron or the DOM, for example scan, search, render, frontmatter, links, arguments, and the instance registry. It can use Node. The CLI and the main process use it.
- `src/shared` holds code and types that all the parts use. It does not use Node, Electron, or the DOM. It holds the messages that the processes send to each other (see [The contracts](#the-contracts)). `types.ts` holds the types of the data in those messages: documents, start options, snapshots, and comments. The other files hold logic that the page needs too: the filter of the file list (`filter.ts`), the headings (`heading.ts`), the comment anchors (`anchor.ts`), the state of a comment thread (`comments-state.ts`), the stdin keys (`stdin-key.ts`), and the file limit of a scan (`scan-limit.ts`).

The unit tests in `test/` test `src/core`, `src/shared`, and the logic of the other folders.

```mermaid
flowchart LR
  CLI["mdb command<br/>src/cli"]
  Term["Terminal"]
  subgraph App["mdb (pixel + Electron)"]
    Main["Main process<br/>src/main"]
    Page["Page<br/>src/page"]
  end
  Files[("Markdown files")]
  CLI -- "starts with the start options" --> Main
  CLI -- "opens a pane" --> Term
  CLI -- "open message, control socket" --> Main
  Main -- "IPC: start, scan, render, watch" --- Page
  Main -- "reads and watches" --> Files
  Main -- "pixels, kitty graphics" --> Term
  Term -- "keys and mouse" --> Main
```

### The layers

Each folder imports only from the folders in this table:

| Folder       | Imports from                                    | Does not use                          |
| ------------ | ----------------------------------------------- | ------------------------------------- |
| `src/shared` | `src/shared`                                    | Node, Electron, the DOM, and packages |
| `src/page`   | `src/page`, `src/shared`                        | Node and Electron                     |
| `src/core`   | `src/core`, `src/shared`                        | Electron and the DOM                  |
| `src/cli`    | `src/cli`, `src/core`, `src/shared`             |                                       |
| `src/main`   | `src/main`, `src/core`, `src/shared`            |                                       |
| `src/dev`    | `src/dev`, `src/main`, `src/core`, `src/shared` |                                       |

oxlint checks these rules. The `overrides` in `.oxlintrc.json` have one entry for each folder, and `pnpm lint` fails when an import or a global breaks a rule. If the page and a Node part need the same logic, put the logic in `src/shared`. Do not export it again from a file in `src/core`: each function has one import path.

TypeScript does not check these rules. All the code has one `tsconfig.json`, with the Node types and the DOM types. A project for each layer does not help: the types of pixel bring the Node types to the page, and the types of highlight.js bring the DOM types to `src/core`.

### The contracts

The processes speak to each other in five ways. Each way has one declaration in `src/shared`, and the code on both sides uses it. Thus TypeScript finds a change that only one side made.

| Contract         | From, to                      | Declaration                                                                      |
| ---------------- | ----------------------------- | -------------------------------------------------------------------------------- |
| Bridge           | Page to main process          | `MdbBridge`, and the channel tables `INVOKE`, `SEND`, and `PUSH`, in `bridge.ts` |
| Remote           | Main process to page          | `MdbRemote`, `OpenRequest`, and `OpenReply` in `remote.ts`                       |
| Control messages | `mdb` command to pane         | `OpenMessage` and `ControlReply` in `control-messages.ts`                        |
| Daemon messages  | Pane CLI to daemon, and back  | `DaemonMessage` in `daemon-messages.ts`                                          |
| Start options    | `mdb` command to main process | `StartOptions` and `PaneSnapshot` in `types.ts`                                  |

- **Bridge**: `window.mdb`. Each call of `MdbBridge` is in one channel table, with the name of its IPC channel. `src/main/preload.ts` makes the bridge from the tables (`invoke`, `send`, and `subscribe`). `src/main/ipc.ts` answers the calls with `handle` and `on`, which take the arguments and the result of a call from `MdbBridge`. The main process sends an event to the page with `push`.
- **Remote**: `window.mdbRemote`. The main process cannot call the page, so it runs a script in the page. Only `remote` (`src/main/remote.ts`) writes that script, and it gives each call of `MdbRemote` with its types. The main process uses it to open a document from an `mdb` command, to get the snapshot of the tabs, and to get the selected text for the copy key.
- **Messages on a socket and start options**: these come as JSON from a different process, which can be an older or a newer mdb. The code does not trust the JSON. A guard reads each value: `controlMessage` and `controlReply`, `daemonMessage`, and `isStartOptions` and `isPaneSnapshot` (`guards.ts`). A guard refuses a value that does not have the correct fields. It accepts a value without the fields that an older mdb leaves out, and it keeps the fields that it does not know, because a newer mdb can add a field.

The page has two more links to the main process, and both are from pixel or Chromium. pixel gives the page the colors of the terminal (`window.pixel`). The main process reads the title of the page (`page-title-updated`).

The records in files are not in `src/shared`. Each one is next to the code that reads and writes it, with its guard: the instance records (`src/core/registry.ts`), the waiting records (`src/core/waiting.ts`), the resume state (`src/core/resume.ts`), and the comments (`src/core/comments.ts`).

## Start mdb

1. `bin/mdb` loads `dist/cli/main.js` and calls `main(argv)`.
2. `parseArgs` (`src/core/args.ts`) makes a `Launch`. A `Launch` holds the start options (`StartOptions`: the folder, the file, the background, the heading, and the terminal tab), the pane options (`--split`, `--size`, `--new`, `--replace`), and the render options (`Render`: `--fps`, `--frames`, and `--present`). The CLI gives the render options to pixel as `PIXEL_FPS`, `TERMINAL_BROWSER_FRAMES`, and `TERMINAL_BROWSER_PRESENT` (`pixelEnv` in `src/cli/launch.ts`). pixel's native engine reads the terminal-browser names for the frames and present settings. An option that the user does not give takes the default of the host (see **Hosts**). If the host has no default, the option is null, and pixel chooses.
3. `chooseAction` (`src/cli/launch.ts`) chooses one of three actions:
   - **here**: stdout is a terminal and there is no `--split`. The CLI sends the start options to the mdb daemon, which shows mdb in this pane. Read [The daemon](#the-daemon). With `MDB_DAEMON=0`, the CLI starts pixel with the package folder and the start options as JSON, and pixel starts Electron with `dist/main/main.js`.
   - **reuse**: a running mdb shows the same terminal tab, and there is no `--new`. The CLI sends the file, the folder, or the stdin document to that mdb. Read [Panes and the control socket](#panes-and-the-control-socket).
   - **split**: in all other cases, the CLI asks the terminal for a new pane. The new pane runs `mdb` with the same options and a hidden `--tab` argument. If stdout is not a terminal (an agent's shell), the CLI acts as if you gave `--split right`.
4. In the main process, `src/main/main.tsx` reads the start options (`startArgument` in `src/main/start-argument.ts`) and calls `openPane` (`src/main/pane.tsx`). `openPane` makes the pixel root, and shows the page in one transparent `WebView`. Then `main.tsx` starts the control socket when the page is ready.
5. The page (`src/page/app.ts`) gets the start options with `window.mdb.start()`. It makes the first tab, and opens the file or the finder.

Before step 3, the CLI reads stdin (`src/cli/stdin.ts`) in these cases: you gave `-`; or you gave no file or folder, and stdin is a pipe, a socket, or a file. With `--title`, that read waits for the end of stdin. Without `-` or `--title`, it stops if no text comes in 5 seconds. Read [Stdin documents](#stdin-documents).

### One process, many pages

The main process keeps the IPC state of each page in its own object: the start options, the scans, the file watchers, and the stdin documents (`attachIpc` in `src/main/ipc.ts`). The IPC handlers are the same for all pages. Each handler finds the state of the page from the sender of the message. Thus one Electron process can show many pages. The daemon shows one page for each pane (see [The daemon](#the-daemon)). The page tests also use two pages in one process. When the root of a pane stops, pixel calls `onExit` of `openPane`. `openPane` then removes the IPC state of the page, with its watchers. This is the same for each way that a root stops, with the daemon and with `MDB_DAEMON=0`.

## The page

The page is a plain DOM app. It does not use a framework. esbuild bundles `src/page/app.ts` into `dist/page/app.js`. The page has no Node access, and it imports only from `src/page` and `src/shared`. It asks the main process only through the `window.mdb` bridge (`MdbBridge` in `src/shared/bridge.ts`), which `src/main/preload.ts` makes. The main process asks the page through `window.mdbRemote` (`MdbRemote` in `src/shared/remote.ts`), which `app.ts` makes. Read [The contracts](#the-contracts).

| File                    | Job                                                                                                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app.ts`                | Applies the terminal colors, makes the tabs, and sets `window.mdbRemote` for the main process.                                                                                                         |
| `tabs.ts`               | The tab bar, the list of tabs, the key listener of the page, the tab keys, file watching for all the tabs, and the routing of remote opens.                                                            |
| `tab.ts`                | One tab: a pane with its own folder, its highlights, one reader, and a finder that it makes when it needs one. It gives a key to the part that it shows.                                               |
| `tab-route.ts`          | Decides where a remote open goes: switch to a tab, use the front tab, replace, or add a tab.                                                                                                           |
| `tab-labels.ts`         | The name on each tab: the document title, and the file name or the folder when two tabs have the same title.                                                                                           |
| `tab-close.ts`          | The front tab after a tab closes, and the stdin documents that no tab has any more.                                                                                                                    |
| `highlights.ts`         | The highlights of each tab. It is the only user of `CSS.highlights`.                                                                                                                                   |
| `finder.ts`             | The file list: filter, text search, and the selection. `finder-text.ts` makes its texts.                                                                                                               |
| `reader.ts`             | The document: the render, the outline, history, live reload, links, the status line, and the scroll keys. It also shows the page for a missing file, and makes find, the task boxes, and the comments. |
| `reader-find.ts`        | Find in the document of a reader: the find field, the matches, and the steps from one to the next.                                                                                                     |
| `reader-tasks.ts`       | The task boxes of a reader: a click changes the file, and a render waits for a change that runs.                                                                                                       |
| `status-line.ts`        | The texts of the status line of a reader, from its state.                                                                                                                                              |
| `diagrams.ts`           | Draws the Mermaid blocks of a document, with the legend.                                                                                                                                               |
| `find.ts`, `history.ts` | Find matches in text, and back and forward history.                                                                                                                                                    |
| `copy-code.ts`          | The copy button on code blocks.                                                                                                                                                                        |
| `legend.ts`             | Reads the legend of a diagram from its comments and its classes.                                                                                                                                       |
| `comments.ts`           | The comments of a reader: the highlights, the open box, the drafts, and the steps from one to the next. It does the work in the DOM.                                                                   |
| `comment-places.ts`     | The places of the comments in a render, their order, the next stop of a step, and the comment that a click opens. It has no DOM calls.                                                                 |
| `comment-changes.ts`    | The change that saves, drops, or sends the text of the box, and if the agent changed a thread. It has no DOM calls.                                                                                    |
| `comment-box.ts`        | The box for a new comment or a thread. `comment-list.ts` is the sidebar with all the comments.                                                                                                         |
| `sidebar.ts`            | A sidebar with sections of items and a mark on one item. The outline and the comments use it.                                                                                                          |
| `doc-text.ts`           | The text of the document in the DOM, and the way from an offset in it to a range and back.                                                                                                             |
| `dom.ts`, `time.ts`     | Small helpers: make an element, mark the matches in a text, scroll to a place, and write a time as "2h ago".                                                                                           |
| `style.css`             | All the styles. The colors come from CSS variables that `theme.ts` makes from the terminal colors.                                                                                                     |

### The place of the reader

When the width of the document changes, the text wraps again. Chromium then keeps the text at the top of the view in place (scroll anchoring). Chromium does not do this when the padding or the margin of the scroller or the document changes at the same time. Thus the styles for the outline change only the grid columns and `justify-content`.

### Tabs

Each tab is a `.tab-pane` element in `.tab-body`. All the panes are in the same position, one on top of the other. A tab that you do not see has the class `background`, which sets `visibility: hidden`. mdb does not use `display: none`, because the reader of a background tab must keep its layout. Then a live reload keeps the scroll position.

Many finders and readers can exist at the same time. Thus the page has these rules:

- **Keys.** The page has one key listener, in `tabs.ts`. No other part listens for keys. The listener handles the tab keys first: `ctrl+t`, `ctrl+w`, `ctrl+h`, and `ctrl+l`. Then it gives the key to the front tab (`onKey`). Thus a tab that is not in front never gets a key. The tab gives the key to the part that it shows: the reader, or the finder while the reader is hidden or renders out of sight (`inView`). The reader gives the key to its parts in this order:
  1. The text field that has the focus: the find field, or the field of a comment (`fieldKey`). A text field takes all its keys. `fieldKey` gives `true` for a key that the part used, `false` for a key that the field takes as text, and `null` for a key from a different place.
  2. The comments (`comments.onKey`), if the reader has a document.
  3. Find (`find.onKey`).
  4. The keys of the document, for example the scroll keys and `escape`.

  Each `onKey` gives `true` when the part used the key. Then no other part gets the key, and the listener stops the default action of the key. For example, `ctrl+h` in a text field does not delete a character. No part stops the propagation of a key. The listener uses the capture phase, so that the page has the key before an element does.

- **Highlights.** `CSS.highlights` (the find highlights and the comment highlights) is one registry for the whole page. Only `highlights.ts` uses it: oxlint refuses `CSS.highlights` in the other files of `src/page`. Each tab has its own `Highlights` (`tabHighlights` in `tab.ts`). Find and the comments give their ranges to it with `paint(name, ranges)`, and do not ask if the tab is in front. The ranges show only while the tab is in front. When a tab comes to the front, the registry gets the highlights of that tab, and no others. When the front tab closes, the registry becomes empty.
- **`isActive()`.** A part asks `isActive()` only to know if the user sees the tab: to mark a comment as seen, to put the dot on a tab for a change that the user did not see, and to start a comment from the right-click menu. A part does not use it for keys or for highlights.
- The reader does not watch files and does not set `document.title`. It calls `onState()`, and `tabs.ts` does these jobs for all the tabs.
- `document.title` is the name of the front tab: the title of its document, or the folder of its file list (`pageTitle` in `tab-labels.ts`). The main process gets each change (`page-title-updated`), and gives the terminal the title `mdb · <name>` through pixel (`root.setTitle`). `terminalTitle` (`src/core/terminal-title.ts`) makes the title. It removes control characters, because a document sets the name, and a control character could end the title sequence and start a different one. It also cuts a long name. When the pane stops, mdb sets an empty title, so that the terminal shows its own title again.

### The right-click menu

The terminal has no menu of its own for the page. The main process draws the menu in the pixel UI, over the `WebView` (`src/main/context-menu.tsx`). The page does not know about it.

1. Chromium tells the main process about a right-click (`onContextMenu` in `src/main/pane.tsx`), with the selected text and the link below the pointer.
2. `menuItems` (`src/main/page-menu.ts`) chooses the items: **Copy** and **Comment** for a selection, and **Copy link address** for a link. With no items, there is no menu.
3. **Copy** and **Copy link address** set the clipboard of the terminal in the main process. **Comment** sends `mdb:comment-request` to the page, and the reader of the front tab opens the comment box for the selection (`onCommentRequest`).

### Snapshots

`window.mdbRemote.snapshot()` gives the tabs of the page as a `PaneSnapshot` (`src/shared/types.ts`). The main process calls it with `remote` (`src/main/remote.ts`). The snapshot has the front tab, and for each tab its folder, whether it shows the file list, and its history. Each history entry has a path and a scroll position. The scroll position is a fraction of the scroll range, so it is near the correct place if the file or the pane size changed. The page does not keep the text of stdin documents. Thus the main process adds them in `stdin`. If a tab waits for the stdin document of the CLI that started the page, `waiting` gives its index. A page that starts with a snapshot and a wait token makes that tab wait again.

`window.mdbRemote.restore(snapshot)` removes all tabs, and makes the tabs of the snapshot. It does one job at a time with the remote opens. The current document of each tab renders at its scroll position. The other history entries render when you go back or forward to them.

## Render a document

1. The reader calls `window.mdb.render(path)`.
2. The main process runs `loadDoc` (`src/core/render.ts`):
   1. `splitFrontmatter` removes the YAML frontmatter.
   2. markdown-it makes HTML. Its plugins add footnotes, task lists, and heading ids. highlight.js colors the code. A `mermaid` code block becomes `<pre class="mermaid">`.
   3. The frontmatter becomes a property list at the top.
   4. sanitize-html removes unsafe HTML. Relative image paths become `file://` URLs.
   5. The result is a `RenderedDoc`: the path, the title, the HTML, the outline, the stamp of the file, and the place of each task box. Read [Task lists](#task-lists).
3. The reader puts the HTML in the page. Then it draws each Mermaid block with Pele, adds the legend from the `%% legend:` comments, adds the copy buttons, makes the outline, and goes to the anchor or the heading.

The title comes from `titleOf` (`src/core/scan.ts`): the frontmatter `title`, else the first level-1 heading, else the file name. The finder rows and the tab labels use the same title.

## Find files

- `scanDocs` (`src/core/scan.ts`) finds the markdown files in a folder. It obeys `.gitignore` files, and skips dot folders, `node_modules`, and the `Library` folder of your home folder. It stops at 5,000 files.
- `filterDocs` (`src/shared/filter.ts`) gives a score to the file names and titles for the text that you type. The page runs it.
- `searchDocs` (`src/core/search.ts`) searches the text in the files.

Each tab can have a different folder. Each time a finder asks for its files, the main process scans the folder again. For each page, it keeps the last scan of each folder, and the text search uses that scan. While a tab shows its finder, `FolderWatchers` (`src/main/watcher.ts`) watches the folder of that tab. When the system reports a change to a markdown file below the folder, the finder scans again and keeps the query and the selection. The watcher does not look at the kind of change, and does not obey the ignore rules: a change to the text of a file, or to a file in `node_modules`, also starts a scan. The finder also scans again each time it comes back into view.

## Live reload

The page sends the paths of all the open documents with `window.mdb.watch(paths)`. `DocWatchers` (`src/main/watcher.ts`) keeps one file watcher for each path. When the modification time or the size of a file changes, the main process sends `mdb:changed` to the page. macOS also reports changes to the metadata of a file, for example from Spotlight. The watcher ignores them, because they do not change the document. Each reader that shows that file renders it again, and keeps its scroll position. If the reader is in a background tab, the tab gets a dot.

## Task lists

mdb does not edit documents. There is one exception: a click on a task box changes `[ ]` to `[x]`, or back, in the file.

- **Render**: `loadDoc` takes the stamp of the file before it reads the text. The stamp is the modification time and the size (`stampOf` in `src/core/stamp.ts`). `DocWatcher` uses the same stamp. A rule after the task list plugin gives each checkbox of the plugin its number (`data-task`). A checkbox from raw HTML gets no number. `taskOffsets` finds, for each box, the byte offset in the file of the character between the brackets. It finds the lines in the text of the file, not in the text of markdown-it, because markdown-it changes the line ends in its own copy. On the line of a task, a footnote label can come before the box. `taskOffsets` goes past the labels to find the box. The `RenderedDoc` has the stamp and the offsets. A stdin document has no stamp and no offsets. A file that is not UTF-8 also has none: its text is not the bytes of the file, so the offsets would be wrong.
- **Page**: the HTML has all boxes disabled. The reader enables the task boxes of a document that has a stamp. On a click, the browser changes the box, and the reader calls `window.mdb.toggleTask` with the path, the stamp, the offset, and the new state. The reader does one toggle at a time, because each toggle needs the stamp that the toggle before it gave. If a new render came before a toggle starts, the reader drops the toggle: the boxes of the new render can be different boxes. The reader removes the focus from the box, and the box is not in the tab order. If not, the page down key would toggle the box too. A render can read the file before a toggle writes it, and come back after. That render would show the box as it was, with an old stamp. Thus the reader does not use a render if a toggle ran or ended while it waited: it waits for the toggles, and asks again (`read` in `src/page/reader-tasks.ts`).
- **Toggle** (`toggleTask` in `src/core/task.ts`): the main process opens the file, and refuses if the stamp is not the stamp of the render. Then it reads the 3 bytes at the offset. It refuses if they are not `[ ]` for a tick, or `[x]` or `[X]` for a clear. This check is for a change that kept the time and the size of the file. Then it writes one byte in place, and gives back the new stamp. mdb never writes the full file. Thus a toggle cannot remove text that a different program wrote at the same time, and a symlink stays a symlink.
- **Refusal**: the reader changes the box back, and shows the problem at the end of the line of the task for 4 seconds.
- **After the toggle**: the write changes the stamp, so the live reload renders the document again in all the tabs that show it.

## Comments

The user comments on a passage in the page, and an agent answers with `mdb comments`. The page and the CLI do not speak to each other: both use the store. Thus the commands work when no mdb runs.

- **Store** (`src/core/comments.ts`): the folder `~/.local/state/mdb/comments` (or `$XDG_STATE_HOME/mdb/comments`) has one JSON file for each document. The name of the file is a hash of the real path of the document, so a symlink and its target have the same comments. `changeComments` makes one change (`CommentChange` in `src/shared/types.ts`): it takes the lock, reads the file again, applies the change, and replaces the file in one step. No writer saves a copy that it read before. Thus two writers do not lose the changes of each other. There is one lock for the whole store, because the id of a thread is unique in the store. mdb does not write over a file that is damaged, or that a newer mdb wrote.
- **Ids**: an agent gives an id such as `k7f2.1`. The number is how many messages of the thread the agent has read. If the user added a message after that, the change fails with `stale`, and the command shows the new messages. `THREAD_ID` in `src/core/comments.ts` is the form of the id, for the store that makes it and for the CLI that reads it.
- **State** (`src/shared/comments-state.ts`): `threadState` tells who has the next word in a thread: `waits for the agent`, `waits for the user`, or `resolved`. A thread waits for the agent when it is not resolved and its last message is from the user. `countComments` counts the threads of each state, the new threads, and the drafts. The CLI and the page both use these functions: the CLI for its list and its last lines, and the page for the status line, the highlights, and the steps. `mdb comments` shows the names of the states. `isShown` tells if a thread shows in the document: it is not resolved, or it is new.
- **Anchors** (`src/shared/anchor.ts`): a comment has no line numbers. Its anchor holds the passage, 60 characters of the text before and after it, and the heading. `placeAnchor` finds the passage in the text of the document, and ignores all white space. A match counts only if the text next to it agrees, or if the passage is long and there is only one match. If two places are equally good, there is no match. The anchor also holds how many times the document had the passage. If there are fewer now, the passage can be the one that went away: then the text on both sides must agree. The result is `found`, `changed` (the text around the passage is there, but the passage is not), or `lost`.
- **Two readers of the text**: the page takes the text from the DOM (`src/page/doc-text.ts`). The CLI has no DOM. `sourceText` (`src/core/source-text.ts`) renders the document with marks that hold the source lines (`renderWithLines`), and reads the text and the lines from the HTML. The two must give the same places. `test/fixtures/anchors.ts` has the cases for both.
- **Changes**: after each change, the store writes the time in the file `.changed`. Each page has a `CommentsWatcher` (`src/main/watcher.ts`) on that file. It does not watch the folder: on macOS, a watch of a folder uses a system service that can be slow or stop, and a watch of a file does not. The page then reads the comments of its document again.
- **Render**: a render replaces the HTML of the document. `beforeRender` takes the open box out, with its text and its cursor, and `afterRender` puts it back. The page finds the places once for each render, and not when the user scrolls or types. Find, copy, and the anchors ignore the box.
- **Arrow**: the box floats over the document (`floatAt`), so the text does not move. It is below the last line of its passage, and its arrow points there (`pointAt`). In the sidebar, it does not float. A `ResizeObserver` moves the box when the document gets a different size.
- **Long threads**: the messages scroll in the box (`.comment-messages`), from the newest message. An element that leaves the document loses its scroll, so `fit` sets it again after each move of the box.
- **Status line**: the open box, or the list, gives its keys to the status line of the reader (`hints`). They replace the keys of the document.
- **Drafts**: the page saves the text of the box at each input, and the main process does the saves in order. There is no delay, because the main process can stop the page without a warning. `draftSave` in `src/page/comment-changes.ts` gives the change for the text, or nothing when the store has the text.
- **Seen**: a change by the agent makes a thread new. The page makes it seen when the user opens it, with the number of messages that it showed. A message that came after that stays new. `hasUnseen` tells if the agent changed a thread. Then a tab that the user does not see gets a dot.
- **Logic without the DOM**: `comments.ts` has the open box and all the work in the DOM. The decisions that do not need the DOM are in `comment-places.ts` and `comment-changes.ts`, and `test/comment-places.test.ts` and `test/comment-changes.test.ts` test them. The cache of the places (`placeCache`) is there too.
- **The skill**: a test in `test/cli-comments.test.ts` runs `mdb comments` on a document, and compares the result with the example in `skill/SKILL.md`. Thus the example cannot be different from what the command shows.

## Stdin documents

A stdin document has no file. A key takes the place of its path everywhere in the page: in the history, in routing, and in the labels. With `--title`, the key is `stdin:title:<title>`, so a later pipe with that title finds the same tab. Without `--title`, the key is `stdin:<uuid>`. The key helpers are in `src/shared/stdin-key.ts`, so the page and the Node parts use the same ones.

- **Storage**: the main process keeps the text in a `StdinStore` (`src/core/stdin.ts`), in memory. The store writes nothing to disk. But for [Program resume](#program-resume), the pane CLI writes the text in the state file of the pane. The page puts the text there with `window.mdb.putStdin(key, doc)` before it routes the open. `mdb:render` and `mdb:classify` look up a key in the store. `renderStdinDoc` renders the text as if it were `stdin.md` in the caller's folder, so relative links and images work.
- **Updates**: when the key is already in the store, `putStdin` sends `mdb:changed` for the key. The live reload path then renders it again, with the scroll position kept, and sets the dot on a background tab.
- **No watchers**: the page and the main process both remove stdin keys from the watch list.
- **Forget**: when a tab closes, the page calls `window.mdb.forgetStdin(keys)` for the stdin keys in its history that no other tab uses.
- **A new mdb**: if no mdb runs, the CLI starts one with a random wait token in its start options (`waitToken`, or `--wait-token` in a new pane). That mdb writes the token in its registry record, and starts with an empty first tab. The CLI waits for the record, and then sends the text over the control socket. Thus the text does not go through a file or the command line, and has no length limit. The open that the CLI sends has the token too. Only that open can use the empty tab; other opens go to new tabs. After the open, or after 20 seconds with no open, the empty tab shows the file list, or closes if other tabs opened.
- **Order**: the CLI sends the time at which it finished reading stdin (`sentAt`). The store does not replace a text with an older one, so a slow pipe cannot overwrite a newer pipe with the same title.
- **Keys**: pixel reads keys from stdin, and it finds its pane from the name of the stdin terminal. When stdin was a pipe, the CLI opens the terminal device from `callerTty()` for pixel, and sets `PIXEL_TTY`.

## Panes and the control socket

An mdb that an agent opens must be easy to find again. Two parts make this possible: the instance registry, and the control socket.

- **Registry** (`src/core/registry.ts`): each running mdb pane writes `<id>.json` in `~/.local/state/mdb/instances` (or `$XDG_STATE_HOME/mdb/instances`). The `id` is the process id of the `mdb` command in the pane (`paneId` in the start options). Thus the pane keeps its id after a crash or an upgrade of the daemon. `src/core/pane-paths.ts` makes all the paths of a pane and of the state folder (`panePaths`, `stateDir`), and reads the id and the kind of a file from its name (`paneFile`). No other module builds these names. The record has the id of the pane (`paneId`), the process id of the Electron that shows the pane (`pid`), the socket path, the terminal tab, the terminal device of the pane, the wait token, and the protocol version (`PROTOCOL`). The tab in the record is the tab in which the pane started. The user can move the pane to a different tab, or to a different session of the terminal. Thus, before the CLI uses a pane of its tab, it asks the terminal for its panes (`listPanes`), and uses the pane only if the terminal still shows a pane with that device in the tab (`panesInTab` in `src/cli/launch.ts`). If not, the CLI opens a new pane. The CLI uses the pane without this check when it cannot tell: the terminal cannot list its panes, the terminal does not give the device of each pane in the tab, or the record has no device. An mdb with no protocol version is from before folder and stdin tabs. The CLI sends only a file to it, and opens a new pane for a folder or for stdin. A record of an older mdb has no `paneId`. Then the name of its socket gives the id (`paneIdOf`). `listInstances` gives only the records of processes that run. It removes nothing, because a CLI lists the panes 10 times each second while a pane starts. Each `mdb` command that uses the panes removes one time what stopped processes left (`sweepPanes` in `src/core/sweep.ts`, which `main` calls): records, control sockets, waiting records, and queue sockets. A pane keeps its id when it comes back in a new daemon. Thus a record is written to a temporary file first, and then renamed, and the sweep removes a record only if the file still has the record of the stopped process (`removeRecord`). It removes the socket of that record only if the socket is older than the record: the new daemon can listen on it already.
- **Waiting** (`src/core/waiting.ts`): before mdb calls the host's `ready()`, it writes `<pid>.waiting` in the same folder, with the id of its pane (`paneId`), its tab, its wait token, and a queue socket (`markWaiting`). A record of an older mdb has no `paneId`. Then its process id is the id (`waitingPaneId`). When `ready()` resolves, it marks the record `ready`. It removes the file when its pane registers. The extension is not `.json`, because an older mdb reads all `.json` files as instances. The CLI that opened the pane reads these files with `listWaiting`. `listInstances` and `listWaiting` both use `readRecords`, which gives only the records of processes that run. The sweep removes the other records (`sweepRecords`). A pane that the user can see waits for about half a second, so the CLI acts only on a record that is more than 2 seconds old (`longWait`). For a file or a folder, the CLI then stops and says that mdb starts when the terminal shows the pane. For stdin, the CLI waits with no time limit and sends the text when mdb starts. A `ready` record is not a long wait.
- **Queue**: while a pane waits, the `mdb` command in it listens on `<pid>.queue.sock`. A later `mdb` command in the same tab sends its document there, because the waiting pane is the newest pane of the tab (`panesToUse`). The queue answers `queued` at once, and the command says that mdb opens the document when the terminal shows the pane. When the pane registers, the `mdb` command in the pane sends the kept documents to the pane in order (`deliverTo` in `src/core/queue.ts`). Until then, a later document goes through the queue too, so that it opens after them: `panesToUse` does not give the registered pane while its queue runs. It finds the pane of a queue by the pane id of the two records. A pane that `panesToUse` gives is an `OpenTarget`: it has only what the CLI uses to send a document, and not the process id of a record. Then the command removes the waiting record and closes the queue. A pane that does not register 30 seconds after the daemon showed it (`opened`) does not take documents any more. It keeps the documents that came, and gives them to the pane if the pane registers later. If the pane closes first, the `mdb` command in the pane says which documents it did not open, after pixel gives the terminal back. The daemon shows the panes one after another, and a pane loads its page while the daemon shows the next panes. Thus with the daemon, a pane CLI that sends its own stdin document waits for its pane for 60 seconds after `opened`, not for 15 seconds after it connects. Without the queue, the document would go to an older mdb pane in the tab. The sweep removes the queue socket of an `mdb` that stopped (`sweepWaiting`): with its record, and also when the record is gone, because the name of the socket gives the process id.
- **Control socket** (`src/core/control.ts`): each mdb pane listens on `<id>.sock` in the same folder. A message is one line of JSON, and so is the reply. `src/shared/control-messages.ts` has their types and their guards. The open message (`OpenMessage`) is `{cmd: "open", path, root, heading, mode, content?, token?}`. `path` is a file, a stdin key, or `null` for the file list of `root`. `content` holds the text of a stdin document. `token` is the wait token of the pane that waits for this document (see [Stdin documents](#stdin-documents)). `openRequest` fills in `root` and `mode` for a message from an older mdb, and gives the `OpenRequest` for the page. The reply (`ControlReply`) is `{error}`, or `{ok: true, heading, result}`. `serveControl` sends an error for a message that it cannot read, and `sendControl` fails for a reply that it cannot read.
- **Ready**: mdb writes its record only after the page calls `window.mdb.ready()`. Thus the CLI never finds an mdb that cannot open a document yet.

When the main process gets an open message, it calls `window.mdbRemote.open()` in the page (`publishPane` in `src/main/publish.ts`). The page does one open at a time, so two pipes with the same title cannot make two tabs. `routeOpen` (`src/page/tab-route.ts`) then decides what to do, in this order:

1. If a tab has the titled stdin key anywhere in its history, update that tab. Do not go to it, unless the message has a heading.
2. For a folder: if a tab shows the file list of that folder, go to that tab. With `--replace`, show the file list in the front tab. If not, open the file list in a new tab.
3. If a tab shows the file, go to that tab.
4. If the front tab shows its finder, open the file in that tab.
5. With `--replace`, open the file in the front tab.
6. If not, open the file in a new tab.

The reply tells the CLI what occurred. The CLI prints the line from `reuseLine`.

### Hosts

The host is the terminal that mdb runs in. `findHost` (`src/cli/host.ts`) gives a `Host`. A host has four parts:

| Part       | Use                                                                                                                         |
| ---------- | --------------------------------------------------------------------------------------------------------------------------- |
| `terminal` | A pixel `Terminal`. It finds the caller's pane and opens new panes.                                                         |
| `render`   | The render options that the host uses when the user does not give them. `withDefaults` merges them with the user's options. |
| `tab()`    | The terminal tab of the pane, for an mdb with no `--tab`.                                                                   |
| `ready()`  | Resolves when the pane is ready. The CLI waits for it before it starts pixel. It can take a long time (see **Waiting**).    |

`main.ts` gets the render defaults, the tab, and `ready()` from the `Host`, and does not check for the name of a terminal. It uses the pixel `Terminal` of the host to find the caller's pane and to open a pane.

The terminal always comes from pixel's `detect`. pixel puts multiplexers, for example tmux, before the terminals that hold them. A multiplexer gets the variables of the terminal that started it, for example the Rex variables. Thus, in tmux in Rex, mdb uses tmux.

`findHost` looks for the name of the terminal in `HOSTS`. If the name is there, mdb uses that host. If not, mdb uses the pixel host.

- **pixel** (`pixelHost`): pixel does all the work, and chooses all render options. In cmux, the tab comes from `CMUX_WORKSPACE_ID`. In herdr, the tab comes from `HERDR_TAB_ID`. In tmux, WezTerm, and kitty, mdb asks the terminal for the pane of the process (`currentPane`), as the CLI that opens a pane does. Thus the two give the tab the same name, and a later `mdb` command finds an mdb that the user started. In other terminals, pixel must script the app to find the pane, and that is too slow for each start. There, the tab is null, and a later command opens a new pane. pixel draws to herdr through the herdr graphics socket.
- **Rex** (`rexHost` in `src/cli/rex.ts`): pixel finds Rex panes and opens them. A Rex pane is a block, and its tab is the window of the block. mdb sets two render options in Rex: at most 60 frames each second, and frames in the escape codes (`inline`). pixel chooses what to send for a new frame. pixel's default frame rate is the highest refresh rate of all the displays, for example 120 on a MacBook. On a local display, 60 is as smooth as 120. When the Rex app connects over a network, for example through Tailscale, each frame goes over the network, and more frames make Rex lag. pixel's default for the frames in Rex is shared memory, which holds pixels that are not compressed. The Rex server reads each such picture and compresses it before it sends the picture to the Rex app. That work grows with the size of the pane, and a scroll in a large pane lags. pixel compresses the frames that it sends in the escape codes, and the Rex server sends them to the Rex app as they are. A new Rex pane starts at 80×24 with 8×16 cells and no pixel size. It gets its real size when a Rex window shows it: about half a second later when Rex is in front, but possibly much later when Rex is minimized. Thus, in an 80×24 pane, `ready()` asks the terminal for the cell size (`CSI 16 t`, `queryCell` in `src/cli/pane-size.ts`). If the cells are 8×16, the pane is a new Rex pane, and `ready()` waits until the pane changes size, with no time limit. Thus, the first frames have the correct size. A real pane can also be 80×24. If the terminal does not send the cell size, `ready()` waits for at most 1 second.

pixel zooms the page when the cell size of the terminal changes, as for a font zoom. A Rex pane that gets its real size after pixel starts looks like a font zoom, and the page becomes about 2.3 times too large. Thus, on each resize, the main process sets the zoom of the page to 1 (`onResize` in `src/main/pane.tsx`). It also does this when the page loads.

pixel takes the display scale from the display that has the mouse pointer when the pane starts. The pane can be on a different display, for example when the pointer is in a window on a second monitor. Then the page is too large or too small. `ctrl+0` (`paneAction` in `src/main/pane-keys.ts`) reads the scale of the display that has the pointer at that time. It sets the zoom to that scale divided by the start scale (`displayZoom`). The resize and the load keep this zoom. If `PIXEL_DISPLAY_SCALE` is set, the zoom is 1.

On a Linux machine with no display (`hasDisplay` in `src/core/display.ts`), Electron sees one display that is not real. Its scale is 1, and the pointer is always at its corner. The display of the user is on a different computer. Thus pixel always starts with a scale of 1, and the page is too small on a display with a scale of 2. There, mdb finds the scale from the height of a terminal cell in pixels (`cellDisplayScale`): a cell of 18 pixels is a scale of 1, and a cell of 36 pixels is a scale of 2. mdb sets the zoom from this scale when the pane starts and on `ctrl+0`.

To change what mdb does in a different terminal, write a function that takes the pixel `Terminal` and gives a `Host`. Add it to `HOSTS` with the name that pixel gives the terminal.

## The agent skill

`skill/SKILL.md` tells Claude Code and Codex how to use mdb. `mdb skill install` (`src/cli/skill.ts`) copies it to `~/.claude/skills/mdb/SKILL.md` and `~/.codex/skills/mdb/SKILL.md`. The Codex copy also gets `skill/codex-note.md` at the top. The install adds a marker comment. It does not change a skill file that does not have the marker.

## Build

`scripts/build.mjs` uses esbuild to make four bundles in `dist/`:

| Bundle                 | Source                | Runs in                                  |
| ---------------------- | --------------------- | ---------------------------------------- |
| `dist/cli/main.js`     | `src/cli/main.ts`     | Node, from `bin/mdb`                     |
| `dist/main/main.js`    | `src/main/main.tsx`   | The Electron main process, through pixel |
| `dist/main/preload.js` | `src/main/preload.ts` | The page, before the page scripts        |
| `dist/page/app.js`     | `src/page/app.ts`     | The page                                 |

The build makes the files in a folder in `build/`, and puts that folder in the place of `dist/` at the end. Thus an mdb that runs from `dist/` never finds half a build. The build also copies `index.html` and `style.css` to `dist/page/`. It also writes `dist/THIRD_PARTY_LICENSES.txt`. That file has the license text of each package that the bundles contain. The build finds these packages in the esbuild metafiles. `dist/` is not in git. `pnpm build` makes it, and `pnpm publish` builds it before it publishes.

## Security

- The page shows HTML from markdown files. sanitize-html removes scripts and unsafe attributes.
- `index.html` has a Content Security Policy. Scripts can come only from local files. The page is a local file, and Chromium does not tell one local file from a different one. Thus the policy stops scripts from the web and scripts in the HTML of a document, but not a script file on the disk. sanitize-html removes each `script` element before that.
- `lockNavigation` (`src/main/navigation.ts`) stops all navigation away from the page. Links go through `classifyLink` (`src/core/links.ts`). `openUrl` (`src/main/open-url.ts`) opens a web link. In a Rex pane, it runs `rex open` with the environment of the pane, so the link opens on the computer of the user, which can be a different computer. The command runs with no parent process (`ORPHAN_SCRIPT` in `src/core/open-url.ts`). If not, `rex open` finds that its parent, the mdb daemon, listens on a DevTools port, and asks the Rex app to forward that port. In other terminals, or if that command fails, it uses `shell.openExternal`, which opens your default browser. On Linux with no display, `shell.openExternal` opens nothing and gives no error. Thus `openUrl` does not call it there. If nothing opened the link, the result has `opened: false` and the problem that `rex open` wrote. Then the page copies the link address and shows a note with the problem next to the link. A different local file opens in Finder.
- The page does not have Node access. The bridge gives it only the calls in `MdbBridge` (`src/shared/bridge.ts`).
- The DevTools of the page are off. pixel turns them on unless `NODE_ENV` is `production`, so `openPane` sets the `devtools` property of the `WebView` (`devtoolsOn` in `src/main/devtools.ts`). A developer turns them on with `MDB_DEVTOOLS=1`.
- mdb writes to a document only in `toggleTask`: one byte, and only where the file has `[ ]`, `[x]`, or `[X]`. Raw HTML in a document can have a checkbox with a `data-task` number. A click on it can only toggle the task that has that number.
- The files of the [comments](#comments) hold parts of documents. Only the user can read them. The page shows messages as text, and never as HTML.
- The state files for [Program resume](#program-resume) have the text of stdin documents. Only the user can read them. An id from `--resume` names a file, so `validResumeId` refuses an id that has a path in it.

## User data

Electron keeps its caches in a user data folder. Electron processes that use one folder at the same time share one disk cache, and that can crash them. Thus each Electron of mdb claims its own folder (`claimProfile` in `src/core/profile.ts`): `~/Library/Application Support/jamesnewton-mdb`, then `jamesnewton-mdb-2`, and so on. A folder is in use while its `mdb.lock` file has the id of a running process. Two new processes can find the lock of a stopped process at the same time. Thus a process moves the old lock aside before it takes the lock, and goes on only if it moved that same lock (`takeLockFile` in `src/core/lockfile.ts`). `claimStart` uses it too. The CLI claims the folder and gives it to Electron with `--user-data-dir`. When all 32 folders are in use, the CLI uses a new temporary folder.

- **One mdb in a pane** (`MDB_DAEMON=0`): the CLI runs as long as mdb, so the CLI holds the folder, and releases it when it exits.
- **The daemon**: the CLI that starts the daemon gives the folder to the daemon (`handOver`). The daemon releases it when it quits (`releaseProfile`). The folder stays, because Chromium writes to it while it quits. The next Electron that needs a folder uses it again.

## The daemon

One Electron process (the daemon) shows all the mdb panes of the user. With `MDB_DAEMON=0`, each pane starts its own Electron, as before mdb 1.0 (`standaloneBackend` in `src/cli/standalone.ts`). `splitCommand` gives `MDB_DAEMON=0` and `XDG_STATE_HOME` to a new pane, because the terminal starts the new pane with its own environment.

- **Pane CLI**: the `mdb` process in the pane does the same work as before up to `host.ready()`. Then it connects to `~/.local/state/mdb/daemon.sock` (`src/core/daemon.ts`), or starts the daemon if no daemon answers (`openInDaemon` in `src/cli/daemon-client.ts`). `runHere` in `src/cli/main.ts` chooses what shows the pane (`PaneBackend`): `daemonBackend`, or `standaloneBackend`. `runPaneSession` in `src/cli/pane-session.ts` does the work of the pane CLI with that backend: the waiting record, the queue, the report for the terminal, the documents for the pane, and the exit code. It does not use `process`. `runHere` gives it the environment, the process id, and a function that writes to stderr (`SessionIo`). Thus a unit test runs the session with its own host and its own backend. A backend gives a `ShownPane`. The backend with its own Electron has no snapshots (`snapshots` is false), does not tell who ended mdb (`byUser`), and has no `openedAt`. `src/cli/deliver.ts` sends documents to a pane that starts: a stdin document, and the documents in the queue of a waiting pane. The pane CLI sends `open-pane` with its terminal device, its folder, its environment, the start options, and the frame cap. `src/shared/daemon-messages.ts` has the messages (`DaemonMessage`) and their guard. The daemon and the pane CLI do not handle a line that the guard refuses. The daemon answers an `open-pane` that it cannot read with an error, because the pane CLI waits for an answer. It stays connected while the pane is open, and exits with the code in the `closed` message.
- **Start**: the pixel command needs a terminal, and the daemon has none. Thus the CLI starts pixel's Electron with pixel's `bootstrap.js` and `dist/main/main.js`, as the pixel command does. `electronLaunch` (`src/cli/electron.ts`) finds the Electron of pixel for the platform. On Linux it adds the Chromium options of the pixel command for a machine with no display. Before the start, `linuxSandboxProblem` checks the Chromium sandbox with the check of pixel, and sets up AppArmor if necessary. pixel does not export this check, so a unit test makes sure that it is still in pixel. The start options are `{"daemon": <socket>}`. The daemon writes to `daemon.log` next to the socket. When the CLI starts a daemon and the log is larger than 1 MB, the CLI moves the log to `daemon.log.1` first (`openDaemonLog`). Only one CLI starts the daemon: it takes the lock file `daemon.sock.starting` (`claimStart`). The other CLIs wait for the socket. The CLI waits for the socket while the daemon that it started runs, for at most 60 seconds, because macOS checks a new Electron before its first start. A lock of a process that stopped, or that is older than 70 seconds, does not block a start. If a second daemon starts all the same, it sees the first on the socket and quits.
- **Code**: `Daemon` in `src/main/daemon.ts` makes the decisions of the daemon. It has no Electron and no pixel. It gets them from a `DaemonHost`: `openPane`, `publishPane`, the snapshot of a page, the stop signals, the exit of the process, and the timers. `runDaemon` in `src/main/daemon-host.ts` gives the host of Electron. A unit test gives its own host (`test/main-daemon.test.ts`).
- **Panes**: for each `open-pane`, the daemon makes one object (`DaemonPane`), and calls `openPane` with the terminal of the pane. pixel reads the terminal and the render options from the environment of the pane (`sessionEnv`). The frame cap is set for each pane with `setRender`. Each pane writes its own registry record and serves its own control socket (`publishPane` in `src/main/publish.ts`). Thus the `mdb` command finds and uses a daemon pane as it finds a pane with its own Electron. A pane CLI of an older mdb sends no pane id. Its pane gets the id `<process id of the daemon>-<number>`.
- **States**: a pane has one of four states. `starting`: the pane CLI got `opened`, but the page cannot take a document yet. `ready`: the page told that it is ready, the pane is in the registry, and the daemon asks the page for snapshots. `moving`: a newer daemon takes the pane (see Upgrade). `closed`: the pane is gone. A page tells that it is ready each time it loads, but the pane goes in the registry one time. A pane that is not `starting` ignores `ready`.
- **Close**: `ctrl+q` stops the root of the pane. The daemon sends `closed`, and the pane CLI exits. The message has `quit: true` when the user ended mdb, and not when the terminal went away (see [Program resume](#program-resume)). If the pane CLI stops first, for example because the user closed the pane, the daemon stops the root of that pane. If a root does not stop, the daemon writes the error to its log and closes the pane.
- **Cleanup**: `dispose` of the pane does all the cleanup of a pane, one time. It stops the snapshot timer. It withdraws the pane: the registry record and the control socket go away. It sends the last message (`closed`, `move`, or `error`), and ends the connection. Then the daemon counts its panes. Each way that a pane ends goes through `dispose`: the user ended mdb, the terminal went away, the pane CLI stopped, a newer build took over, or the pane did not start. `dispose` withdraws the pane before it sends the last message. Thus, after `move`, the new daemon can write the files of the pane with the same names. No `mdb` command removes the files of a pane that is open, so only the daemon removes them.
- **Idle**: the daemon quits 15 seconds after its last pane closes.
- **Snapshots**: each second, the daemon asks each page for its snapshot (see [Snapshots](#snapshots)). It adds the text of the stdin documents, and sends the snapshot to the pane CLI if it changed. The pane CLI keeps the last snapshot in memory.
- **Crash**: if the socket closes with no `closed` message, the daemon stopped. The pane CLI connects again, or starts a new daemon, and sends `open-pane` with the last snapshot in the start options (`snapshot`). The page then shows the tabs of the snapshot, and not the start document. After 3 crashes in 60 seconds, the pane CLI stops and prints an error (`Restarts`). A daemon that was killed can take a new connection for a moment before it goes away. Thus a close before the daemon sent `opened` is not a crash: it has its own limit of 10 in 60 seconds. The pane CLI also waits 100 ms before it connects again. The pane always comes back with the tabs of its last snapshot. A pane that waits for a stdin document keeps its wait token while no snapshot shows that the document came: when there is no snapshot yet, or when a tab still waits (`restartStart`). Thus the CLI that sends the document finds the pane in the new daemon. If the pane CLI sent the document itself, it sends it again. A page gives no snapshot while it restores one, so that a snapshot with half the tabs does not replace a good one. A split pane can lose a stdin document that came less than 1 second before a crash: the opener CLI sent it, and the pane CLI does not have it.
- **Upgrade**: the build stamp of mdb is the time of `dist/main/main.js` (`buildStamp`). The pane CLI sends its build in `open-pane`. If the build of the CLI is newer than the build of the daemon (`takesOver`), the daemon hands over: it closes its socket, sends `move` to the CLI, sends a last snapshot of each pane, stops each pane, sends `move` to each pane CLI, and quits. It waits at most 500 ms for the last snapshot of a page. While it hands over, a CLI that sends `open-pane` on an open connection gets `move` too. The CLI whose pane was not open yet (no `opened` message) starts the new daemon. The other pane CLIs wait for the new daemon, and send `open-pane` with their last snapshot. Thus the panes come back with their tabs, in the code of the new build. Only a newer build takes over, so that two copies of mdb (for example a global one and a development one) do not move the panes again and again. A pane CLI of an older build can use a daemon of a newer build, if the protocol of the CLI is not newer than the protocol of the daemon.
- **Crash with two builds**: after a crash, a pane CLI of an older build can be the one that starts the daemon. A CLI of a newer build can connect before the CLI that started it. Then the daemon hands over and quits, and no daemon listens until the newer CLI starts its own. The CLI that started the daemon sees that it stopped with exit code 0 (`gaveWay`): a crash gives a different code. It releases the lock, and waits at most 10 seconds for the daemon of the other CLI before it starts a daemon again. It does the same if it connected to its daemon, and the daemon dropped the pane before it showed it. Without this wait, the older CLI can start its daemon again and again, and the newer CLI stops after 5 moves. A daemon that stopped with an error does not give this wait: the CLI stops and prints an error.

## Program resume

A terminal that uses the [Program Resume Protocol](https://www.superlogical.com/rex/docs/build/program-resume) (OSC 7577) can start a program again after the terminal starts again. Such a terminal gives a token in `OSC7577_TOKEN` to the first process of each pane. A program that has the token writes a report to the terminal. The report is an escape sequence with the process id, the time, the command that starts the program again, and a hash of these values and the token (`resumeReport` in `src/core/resume.ts`). mdb reports, so that a pane comes back with its tabs.

- **Token**: `main` takes the token out of the environment before it does other work (`takeResumeToken`). A process that has the token can report. Thus no child process gets it: not the daemon, not the programs that the daemon starts, and not the command of the terminal.
- **Report**: only the pane CLI reports (`startResume` in `src/cli/resume.ts`), and only when the backend has snapshots (`snapshots` of the `PaneBackend`): the daemon has, and with `MDB_DAEMON=0`, the CLI has no snapshots. The CLI reports in `runPaneSession` before `host.ready()`, because the terminal can start again while mdb waits for its pane. pixel does not draw at that time, so the report cannot go into the middle of a frame. The report has the command `mdb --resume <id>` and the folder of the CLI. The command has no other options, so that a rule of the terminal can name the full command. `resumeProgram` gives the start of the command. It is the name `mdb` when the first `mdb` on the `PATH` is this mdb. The name stays correct when mdb or Node gets a new version. If not, it is the path of `bin/mdb`. The file has the name `mdb`, with no `.js`, because a rule of the terminal names the program by the last part of its path. Rex trusts a path only when it is the file that the process runs, and when the process got that file as an absolute path. A global install starts mdb with an absolute path, through a link or a small script. A report has at most 2048 bytes. If the command is too long, mdb sends no report.
- **State**: a report has no room for the tabs. Thus the pane CLI saves a state file for each pane: `~/.local/state/mdb/resume/<id>.json` (`saveResume`). The file has the start options of mdb (the document, the background, the heading, and the render options), and the last snapshot of the pane. The CLI writes the file when it reports, and again for each `snapshot` message (`snapshot` of `PaneEvents`, from `onSnapshot` of `openInDaemon`). It writes a temporary file and renames it, so that a reader never sees half a file. A snapshot has the text of the stdin documents. Thus the folder has mode 0700 and the files have mode 0600.
- **Start again**: the terminal runs `mdb --resume <id>`. `main` loads the state (`loadResume`), and uses its start options, not those of the command line (`resumedLaunch`). `runPaneSession` puts the snapshot in the start options, as after a daemon crash, and the page shows the tabs of the snapshot. If the state has no snapshot yet, mdb opens the first document again. If the file is missing or bad, mdb starts as `mdb` with no arguments. The new mdb reports again with the same id.
- **End**: the pane tells the daemon if the user ended mdb (`quitByUser` in `src/main/pane.tsx`): with `ctrl+q`, with `ctrl+c`, or from the page. Then the `closed` message has `quit: true`, and `byUser` of the exit of the pane (`PaneExit`) is true. Only then, the pane CLI writes a report with `clear=1`, and removes the state file. It writes after `closed`, when pixel gave the terminal back. A pane that stops for a different reason can be a pane whose terminal went away: the daemon can see that before the signal stops the CLI. That pane must come back, so its record and its state stay. If the terminal does not start mdb again, the state file stays. Each pane CLI that reports removes the state files that mdb did not save or load for 30 days (`expireResumes`).

## Tests and tools

| Tool                                               | What it checks                                                                                                                                                                                                                                                                    |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test`                                        | Unit tests (vitest) in `test/`. They test `src/core`, `src/shared`, the CLI logic, the file watchers, and the pure page modules.                                                                                                                                                  |
| `pnpm test:page`                                   | Opens the real page offscreen in Electron, and runs the vitest tests in `test/page/`: keys, clicks, page checks, and screenshots. The screenshots go to `build/page/`.                                                                                                            |
| `pnpm test:all`                                    | Runs `pnpm test`, then `pnpm test:page`, then `pnpm test:smoke`.                                                                                                                                                                                                                  |
| `pnpm test:smoke`                                  | Starts mdb in a pseudo-terminal, with the daemon and with its own Electron. It makes sure that mdb draws, stays open, and writes no errors. It kills and upgrades a daemon, and makes sure that the panes come back. It also runs the built `mdb` command for its error messages. |
| `pnpm typecheck`, `pnpm lint`, `pnpm format:check` | TypeScript, oxlint (with the rules of [the layers](#the-layers)), and oxfmt.                                                                                                                                                                                                      |

For how to use these tools, read [Testing mdb](testing.md).

The page tests use `src/dev/page-driver.ts`. The driver uses the real IPC handlers from `src/main/ipc.ts`, but not pixel. Thus they test the page and the main process logic, but not the drawing in the terminal or the terminal keys. Use the smoke tests and a real terminal for those. A test can ask the driver to publish the page with `publishPane`. Then the test uses the registry and the control socket, as the `mdb` command does.
