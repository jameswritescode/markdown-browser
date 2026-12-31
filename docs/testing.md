# Testing mdb

This document tells you how to test a change to mdb. It is for people and for coding agents. mdb has these types of test:

| Test        | Command                   | What it tests                                                                                    |
| ----------- | ------------------------- | ------------------------------------------------------------------------------------------------ |
| Unit tests  | `pnpm test`               | The logic in `src/core` and `src/shared`, the CLI logic, the watchers, and pure page modules.    |
| Page tests  | `pnpm test:page`          | The real page and the real IPC, in an offscreen Electron window.                                 |
| Smoke tests | `pnpm test:smoke`         | The real app in a pseudo-terminal: it starts, draws, and comes back after a crash or an upgrade. |
| Linux smoke | `pnpm smoke:linux [file]` | The smoke test on Linux, in a container, with mdb installed from a package.                      |
| Live checks | `pnpm live …`             | The parts that need a real terminal: new panes, terminal keys, the menu, and the drawing.        |

Before you commit, run all of these commands. They must pass:

```sh
pnpm test:all
pnpm typecheck
pnpm lint
pnpm format:check
```

`pnpm test:all` runs the unit tests, the page tests, and then the smoke tests.

## Unit tests

The unit tests use vitest. They are in `test/`, one file for each module. Fixture folders and files are in `test/fixtures/`.

Write a unit test when the code does not need the DOM or Electron. If page code has logic that you can test alone, put the logic in its own module without DOM calls. For example, `src/page/tab-route.ts` and `src/page/status-line.ts` are pure modules, and `test/tab-route.test.ts` and `test/status-line.test.ts` test them.

Code that starts a process can take the start as an option. For example, `openInDaemon` (`src/cli/daemon-client.ts`) takes a `start` function. `test/daemon-client.test.ts` gives it a fake daemon on a socket in a temporary folder. Thus the test can crash the daemon and move the pane, with no Electron. In the same way, `runPaneSession` (`src/cli/pane-session.ts`) takes its host, its backend, and what it uses of the process. `test/pane-session.test.ts` gives it a host and a backend of the test, and a state folder of its own.

Main process code that needs no Electron is in its own module too. For example, `menuItems` (`src/main/page-menu.ts`) chooses the items of the right-click menu, and `test/page-menu.test.ts` tests it.

The daemon gets Electron and pixel from a `DaemonHost` (`src/main/daemon.ts`). `test/main-daemon.test.ts` gives it a host of the test: panes that are plain objects, a list of the published panes, a count of the exits, and timers that run only when the test moves the time (`advance`). The test connects to the daemon on a real socket in a temporary folder, as a pane CLI does. It checks the messages that each pane CLI gets, when a pane goes in the registry and out of it, the snapshots, the move to a newer build, and the idle quit. Thus a test of 15 seconds of idle time takes no time. When you change `src/main/daemon.ts`, write the test there first.

## Page tests

The page tests use vitest. They are in `test/page/`. Each test opens the real mdb page in an offscreen Electron window, with the real preload and the real IPC handlers. Thus scan, search, render, links, and file watching are real. The test pushes keys, clicks, and runs JavaScript in the page, and checks the results with `expect`.

The page tests do not use pixel to draw, and they do not use a terminal. Thus they do not test the terminal keys, the right-click menu, or the drawing in the terminal. Use the smoke test and live checks for those. A page test can use the control socket of the page: read `publish` in [The Page object](#the-page-object).

### Run the page tests

To build mdb and run all the page tests:

```sh
pnpm test:page
```

If you already built mdb, you can run the tests without a build. You can also give a part of a file name, or `-t` and a part of a test name:

```sh
pnpm exec vitest run --config vitest.page.config.mts reader
pnpm exec vitest run --config vitest.page.config.mts -t outline
```

`pnpm test` does not run the page tests, because they need a build and they are slower. `pnpm test` does not build mdb. `pnpm test:all` runs the unit tests, the page tests, and the smoke tests.

### How the page tests work

- `test/page/page.ts` gives `openPage`. `openPage` starts the Electron of pixel with `src/dev/page-harness.ts`, and gives a `Page` object.
- The harness opens the page with `src/dev/page-driver.ts`. The harness reads one command on each stdin line, and writes the result on stdout.
- `src/dev/page-preload.ts` adds a small `window.pixel` stand-in to the real preload. The stand-in gives the page a terminal theme. It also adds `window.mdbTest.changed(path)`, which sends the page a change event for `path` at once, as the main process does when a file or a stdin document changes.
- `test/page/setup.ts` bundles the harness and the preload before the tests start.
- Each test starts its own window. Thus a test does not get the state of a different test. Call `page.close()` after each test.
- Each Electron gets its own user data folder in `build/page-data/`. Electron processes that share one folder share one disk cache, and they can crash.
- If Electron stops, or the page stops, the test fails at once. The error gives the end of the Electron stderr.

### The Page object

| Call                         | Result                                                                                                      |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `page.key("b", ["control"])` | Pushes a key, with modifiers if you give them. Use Electron key names, for example `Escape`.                |
| `page.type("plan")`          | Types the text, one character at a time.                                                                    |
| `page.click(selector)`       | Clicks the center of the element. Fails if the selector finds no element.                                   |
| `page.hover(selector)`       | Moves the mouse to the center of the element. Fails if the selector finds no element.                       |
| `page.scroll(700)`           | Scrolls the reader (or the page) down by the number of pixels.                                              |
| `page.eval(code)`            | Runs JavaScript in the page and gives the result. If the result is a promise, it waits.                     |
| `page.twinEval(code)`        | Runs JavaScript in the twin page (see `twin` below), as `page.eval` does.                                   |
| `page.shot("top")`           | Saves `top.png` and `top.txt` in `build/page/<test file>/`. Tries again when Chromium has no frame to copy. |
| `page.clipboard()`           | Gives the text that the page copied with `window.mdb.copy`, in order.                                       |
| `page.opened()`              | Gives the web links that the page opened, in order. The test does not open a browser.                       |
| `page.log`                   | The console messages of the page, and `quit` when the page asked mdb to quit.                               |

`openPage` takes `args` (the `mdb` arguments), and also `cwd`, `width`, `height`, `theme`, `background`, `twin`, `snapshot`, `state`, `publish`, and `cannotOpenLinks`. `args` are relative to `cwd`. The default `cwd` is the repository root.

`cannotOpenLinks: true` makes the page work as on a computer that cannot open a web link. A string value is the problem that the opener reports.

`snapshot` puts a snapshot in the start options, as the daemon does after a crash. Its paths must be absolute.

`state` is the state folder of the page (`XDG_STATE_HOME`). By default, each page gets its own empty folder, so that a test never sees your comments. Give the same folder to two pages, or to a page and `commentsCommand`, to test comments. `makeStore` in `test/page/comments-tools.ts` makes a folder, and gives the actions of an agent. It also has the helpers that select text and read the highlights.

`twin` gives the `mdb` arguments of a second page in the same Electron process. Use `page.twinEval(code)` to run JavaScript in it. When the twin asks mdb to quit, `page.log` gets `twin-quit`. Use a twin to test two pages in one process, or to restore a snapshot into a new page.

`publish: true` publishes the page as mdb publishes a pane (`publishPane` in `src/main/publish.ts`). The page gets a record in the registry and a control socket, in its state folder. Give a `state` folder with a short path, for example from `mkdtempSync("/tmp/mdb-control-")`: the path of a socket has a limit of approximately 100 characters. The test finds the pane with `listInstances`, and sends a message with `sendControl`, as the `mdb` command does. The twin is not published. For an example, read `test/page/control.test.ts`.

`test/page/page.ts` also gives `makeFiles`, `writeFile`, `removeFile`, and `sleep`. The paths are relative to the repository root.

### Write a good page test

- **Prove the test first.** Write the test with the values that you want. Run it before you change the code, and make sure that it fails for the correct reason. Then change the code, and run it again.
- **Wait for a result, not for a time.** Use `await expect.poll(() => page.eval(…)).toBe(…)`. `expect.poll` tries again until the result is correct or 5 seconds pass. A key gets to the page after `page.key` returns. Thus, after a key, poll for what the key does. A read that runs one time can come before the key, and the test then fails on a slow computer.
- **Use `sleep` only to show that something does not change.** A poll passes at once if the value is already correct. For example, to show that a file change in a background tab does not change the front tab, wait, then check. A file change needs more than 500 ms, because the watchers wait before they tell the page.
- **Do not poll code that changes the page.** `expect.poll` can run the code many times. Run code such as `T.open(…)` or `scrollTop = 400` once with `await page.eval(…)`, and then poll for the result.
- **Use fixture documents, not the real docs.** Open files in `test/fixtures/`, or make them in `build/page-files/` with `makeFiles` and `writeFile`. Read them with `readFile`. Give each test file its own folder, because vitest runs the test files at the same time. Only the showcase test uses `docs/showcase.md`, because it checks that document. Do not change `test/fixtures/pages/` to show a new feature: change `docs/showcase.md`.
- **Return many values at once.** For example, `[document.title, document.querySelectorAll('.tab').length]`. The diff then shows all of them.
- **Use `?.` in `eval`.** Then a missing element gives `undefined`, not an error.
- **Use `toMatchInlineSnapshot()` for large values.** Run vitest with `-u` to write the value into the test. Then read the `git diff`, and make sure that the value is correct. `-u` writes what the page does now, and that can be wrong.
- **Do not expect values that change from run to run**, for example relative times ("2d ago"), absolute paths, or images from the web. Return only the stable part.
- **Find the front tab.** The page can have many tabs. The front tab is `.tab-pane:not(.background)`. The visible reader is `.reader:not([hidden])`, and the visible finder is `.finder:not([hidden])`.
- **Send a document from "outside".** `window.mdbRemote.open({ path, root, heading, mode })` does the same thing as an `mdb` command that uses an open mdb. It returns `{ heading, result }`. Build absolute paths from `location.pathname`. For an example, read `test/page/remote.test.ts`. To send the document through the control socket, as the `mdb` command does, use `publish`.
- **Send a change at a set time.** The main process can send a change event before or after the reply to a call. To test an order, call `window.mdbTest.changed(path)` (or `window.mdbTest.commentRequest()`, for **Comment** in the right-click menu) at that time, for example from a `MutationObserver`. For an example, read `test/page/stdin.test.ts`.
- **Make page helpers once.** An `eval` can make an object on `window`, and later calls can use it. `test/page/tabs.test.ts` makes `window.T`.
- **Look at the screenshots** in `build/page/`. An `expect` value does not show if the page looks wrong.

### The test files

| File                      | What it tests                                                                      |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `reader.test.ts`          | The outline, a diagram, links, the history keys, a narrow window, and navigation.  |
| `keep-place.test.ts`      | The text stays in place when the outline or the width of the document changes.     |
| `find.test.ts`            | The reader scroll keys, and find in the document.                                  |
| `finder.test.ts`          | The file list, the filter, text search, the mouse, and keys without the focus.     |
| `finder-files.test.ts`    | An empty folder, and files that are added or removed.                              |
| `search-open.test.ts`     | Enter on a search result opens the file at the match.                              |
| `frontmatter.test.ts`     | Frontmatter titles in the finder, and the frontmatter block in the reader.         |
| `live.test.ts`            | The reader shows file changes and a removed file.                                  |
| `tasks.test.ts`           | Task boxes: a click changes the file, refusals, and stdin documents.               |
| `reopen.test.ts`          | A document opened from the finder never shows the old document.                    |
| `remote.test.ts`          | A remote open with a heading, and a heading that does not match.                   |
| `control.test.ts`         | The control socket: the registry, a file, a heading, `--replace`, stdin, a folder. |
| `tabs.test.ts`            | Tabs: open, switch, the state of each tab, file changes, close, and quit.          |
| `keys.test.ts`            | The order of the keys, the keys in a text field, and keys and highlights in tabs.  |
| `stdin.test.ts`           | Documents from stdin in tabs.                                                      |
| `sessions.test.ts`        | Two pages in one process: start options, stdin documents, and quit.                |
| `snapshot.test.ts`        | A snapshot of the tabs, a restore into a new page, and a start with a snapshot.    |
| `copy-code.test.ts`       | The copy button of a code block.                                                   |
| `legend.test.ts`          | The legend below a diagram, and a legend name that is not correct.                 |
| `comments.test.ts`        | Comments: write, answer, resolve, drafts, reloads, and the places of passages.     |
| `comment-list.test.ts`    | The comments sidebar, the counts, `m` and `M`, changed passages, and the speed.    |
| `comments-bridge.test.ts` | The calls for comments, and a change from the command line.                        |
| `wide.test.ts`            | The layout in a wide window.                                                       |
| `showcase.test.ts`        | `docs/showcase.md`: diagrams, images, alerts, and code, with screenshots.          |

## Smoke tests

```sh
pnpm test:smoke
```

The smoke tests (`test/smoke/`) start the real `mdb` in a pseudo-terminal.

`smoke.test.ts` starts mdb one time with the daemon, and one time with its own Electron (`MDB_DAEMON=0`). Each test checks three things:

- mdb draws a frame with kitty graphics within 30 seconds. A query that pixel sends when it starts is not a frame.
- mdb still runs 2 seconds after it drew.
- The logs of mdb have no errors: the daemon log, and the pixel log.

`lifecycle.test.ts` tests that the panes come back when their daemon goes away, and that mdb cleans its state folder:

- **Crash**: the test starts a pane, and kills the daemon (`kill -9`). The `mdb` command of the pane must start a new daemon. The pane must draw again, and keep its id in the registry.
- **Upgrade**: the test starts a pane. Then it starts a second pane from a copy of the build that has a newer build stamp. The two panes must be in one new daemon of the newer build. The old daemon must stop. The first pane must keep its id, and draw again. The copy is in `build/smoke/upgrade/newer`, so the test does not change `dist/`. The copy is in the repository, so that it finds the packages of the repository.
- **Close**: the test starts two panes, and stops the `mdb` command of the first, as the terminal does when it closes a pane. The record and the control socket of the first pane must go away. The second pane must stay, and must draw a document that the test sends. The test does this with the daemon, and with `MDB_DAEMON=0`. With `MDB_DAEMON=0`, the Electron of the first pane must stop.
- **Sweep**: the test puts a record, a waiting record, and a queue socket of a stopped process in the state folder, and starts a pane. The `mdb` command must remove them.

After the crash and after the upgrade, the test sends a document to the control socket of the pane, and the pane must draw it. After each case, the registry must have no waiting record, no queue socket, and no lock, and the logs must have no errors.

`launcher.test.ts` runs the built `mdb` command with bad arguments, and checks the error message and the exit code. It is a smoke test because it needs the build.

Each test gets a new state folder, `/tmp/mdb-smoke-…`. Thus it starts its own daemon, and never uses a daemon that shows your panes. The folder is not in the repository, because the path of a socket has a limit of approximately 100 characters. The output of each pseudo-terminal and a copy of the logs go to `build/smoke/<test>/`. At the end, the test stops its daemon, and removes the state folder.

A test stops only a daemon of its own state folder. It takes the process id from the registry of that folder, and makes sure that the command of the process has the daemon socket of that folder. Do not stop a process by a pattern of its name.

With no path, the tests in `smoke.test.ts` show the file list of the repository. Set `MDB_SMOKE_PATH` to open a file or a folder. The smoke tests do not show the page. Use the page tests for that.

`test/smoke/run.ts` does the work. It uses only Node, so that `scripts/smoke.mjs` and the Linux container can use it with no build. To run one smoke test and see what it found, use `pnpm smoke [file|folder]`. Add `MDB_DAEMON=0` to test mdb with its own Electron.

### Linux

mdb is for macOS, but a user can install it on Linux. `pnpm smoke:linux` tests that (`scripts/linux.sh`). It needs Podman or Docker. It does these steps:

1. It packs mdb with `pnpm pack`.
2. It makes a Debian image with Node and the libraries of Electron (`scripts/linux/Dockerfile`).
3. It installs the package with `npm install -g` as a user that is not root.
4. It runs `scripts/smoke.mjs` in the container, on the installed mdb (`MDB_BIN`).

The container has no display, no GPU, and no D-Bus. Chromium logs errors about them, also through the pixel command. On Linux the smoke tests ignore these errors.

The smoke tests remove the `REX_`, `HERDR_`, and `TERM_PROGRAM` variables. Thus, in Rex, mdb does not wait for a Rex pane size in the pseudo-terminal. In herdr, pixel sends the frames to the pseudo-terminal, not to the herdr pane.

## Stress test

`pnpm stress` tests the mdb daemon with many panes. It takes about 3 minutes. It does these steps:

1. It starts 6 panes at the same time in pseudo-terminals: files, folders, and stdin.
2. It opens a marker tab in each pane.
3. It crashes the daemon (`kill -9`), or it upgrades mdb (it makes `dist/main/main.js` newer, and starts one more pane). It does this 6 times. One crash comes while the panes come back from the crash before.
4. After each step, it makes sure that all the panes are in one new daemon, with the same ids and their marker tabs. It also makes sure that no waiting record, queue socket, or lock is left.
5. It closes all the panes, and makes sure that the daemon quits.

Use `--panes <n>` and `--rounds <n>` to change the numbers, for example `node --no-warnings scripts/stress.mjs --panes 12`. The panes close on the third crash in 60 seconds, so the test waits between crashes. Like the smoke test, it uses its own state folder (`build/stress/state`), and never uses a daemon that shows your panes. Run it when you change the daemon, the registry, the queue, or the locks. The smoke tests have one crash and one upgrade, with one and two panes. Only the stress test has many panes that start at the same time, and one crash after another.

## Live checks

Some parts work only in a real terminal: a new pane that the terminal opens (`--split`), the `mdb` command that finds the mdb pane of its terminal tab, the terminal keys, the mouse, and the right-click menu. Do these checks by hand in cmux, Ghostty, Rex, or herdr. The tests check only parts of them: a page test sends messages to the control socket of a page, a unit test chooses the items of the menu, and the smoke tests crash and upgrade a daemon. No test draws the menu or clicks in it, and no test sends a key through a terminal. Use `pnpm live`, not the installed `mdb`:

```sh
pnpm live docs/showcase.md --split right --new
pnpm live docs/usage.md                         # opened … in a tab in the mdb pane
pnpm live docs/showcase.md --heading tables     # switched to …
pnpm live README.md --replace                   # showing … in the mdb pane
pnpm live docs                                  # opened the file list of docs in a tab …
printf '# One\n' | pnpm live --title Check      # opened Check in a tab …
printf '# Two\n' | pnpm live --title Check      # updated Check in the mdb pane
pnpm live - </dev/null                          # mdb: stdin is empty
```

`pnpm live` builds mdb, and then runs your copy with the arguments that you give. Each worktree gets its own state folder, `/tmp/mdb-live-<user id>-<hash>`, and thus its own daemon, tabs, and comments. It never uses the daemon that shows your other panes. The path is short, because the path of a socket has a limit of approximately 100 characters.

Do not run `node bin/mdb` with your usual state: when it starts a new pane, the daemon moves all your open panes to the build of the worktree.

To check a pipe into mdb in the current pane, run `printf '# Hi\n' | pnpm live` in a shell pane, and make sure that the keys work. `cmux send-key` does not reach mdb. To quit mdb from a script, send the raw byte: `cmux send --surface <surface> $'\x03'`.

To check the daemon, open two or more panes. Then make sure that one Electron shows all the panes (`pgrep -fl daemon.sock`), that `ctrl+q` closes only its own pane, that the daemon quits about 15 seconds after the last pane closes, that the panes come back with their tabs after `kill -9` of the daemon, and that an upgrade moves the panes. To check an upgrade, run `pnpm build` (or `touch dist/main/main.js`), and then open one more pane. Stop only the daemon of `pnpm live`: its process has your live state folder in its command. Its log is `mdb/daemon.log` in that folder.

After you change the code, add `--new`: the daemon of `pnpm live` moves its open panes to your new build only when a new pane starts. A document that opens in an open pane shows with the old code. With `MDB_DAEMON=0`, an mdb that is already open uses its old code: quit it with `ctrl+q`, or open a new pane with `--new`.

In cmux, an agent can find and close the test pane:

```sh
cmux tree                              # find the surface of the mdb pane
cmux close-surface --surface surface:56
```

In Rex, an agent can find and close the test pane:

```sh
rex block ls -s "$REX_SESSION"        # find the block of the mdb pane (the new block)
rex block close -s "$REX_SESSION" block:…
```

In herdr, an agent can find and close the test pane:

```sh
herdr pane list                       # find the pane id of the mdb pane
herdr pane close <pane_id>
```

Do not close panes that you did not open.

To check comments, open a document, select text, and press `c`. Also use **Comment** in the right-click menu: the page tests do not have that menu. Then run `pnpm live comments` and `pnpm live comments reply <id> <text>` in a different pane, and see that the answer shows. Your own comments stay as they are, because `pnpm live` has its own state.

### Check that the terminal can start mdb again

In Rex, you can see the command that mdb reported, and if Rex trusts it. You do not start Rex again for this check. Rex needs the trust rule for mdb: see [Rex](usage.md#rex).

```sh
pnpm build
block=$(rex run --split=right --focus=false -- /usr/bin/env XDG_STATE_HOME="$(node scripts/live.mjs --state)" node "$PWD/bin/mdb" "$PWD/docs/showcase.md" | tail -1)
rex block call -b "$block" program_resume_records   # look for "trusted": true
rex block close "$block"
```

Start your copy with the absolute path of `bin/mdb`, as in the example. With `node bin/mdb`, Rex gives the reason `program_differs`, and does not trust the command. An mdb that takes its state from a different `XDG_STATE_HOME` does not find its saved tabs when the terminal starts it again, because the terminal does not give that variable to the command.

### Find the mdb that you opened

Other mdb processes can run on the computer, for example in a different Rex session or a different cmux workspace. Each mdb writes a record in `mdb/instances/` in its state folder. For `pnpm live`, this is `/tmp/mdb-live-<user id>-<hash>`. The record gives the `pid` of mdb and its `tab`. The `pid` is the process of the Electron. All the panes of the daemon have the `pid` of the daemon. The name of the record is the process id of the `mdb` command in the pane. The newest record is not always your mdb. Thus, do not use the newest record. Do these steps:

1. Before you open the pane, list the records.
2. Open the pane.
3. List the records again. Find the new record that has the `tab` of your pane.

```sh
dir="$(node scripts/live.mjs --state)/mdb/instances"
ls "$dir"                              # before
pnpm live docs/showcase.md --split right --new
ls "$dir"                              # after: find the new file
cat "$dir"/<new record>.json           # make sure that "tab" is your tab
```

The `tab` is different in each terminal:

| Terminal | `tab` of your pane                                                       |
| -------- | ------------------------------------------------------------------------ |
| Rex      | The `window_id` of your block in `rex block ls -s "$REX_SESSION" --json` |
| cmux     | `$CMUX_WORKSPACE_ID`                                                     |
| herdr    | `$HERDR_TAB_ID`                                                          |

The `mdb` command uses the same rule. It sends a document only to an mdb in the tab of the caller. Do not measure, stop, or close an mdb that you did not open.

The page tests cannot send keys through the terminal. Thus, check new keys in a real terminal too. mdb sees `ctrl+[`, `ctrl+h`, and `ctrl+l` only if the terminal uses the kitty keyboard protocol.
