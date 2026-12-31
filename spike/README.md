# tgk spike

This spike shows the real mdb page with [tgk](https://github.com/terminal-graphics/tgk) and Ladybird, without pixel and without Electron. It is an experiment. It is not a product.

## The parts

- `tgk-host/`: a Rust program. It opens the terminal with tgk, shows the page in a Ladybird surface, and moves messages between the page and the sidecar.
- `sidecar/sidecar.ts`: a Node program. It does the work of the mdb main process with the code in `src/core` and `src/main/watcher.ts`. It reads and writes JSON lines on stdio.
- `page/shim.js`: gives the page `window.mdb` and `window.pixel`. It sends each call to the host with `window.tgk.postMessage`.
- `build.mjs`: builds the page, the sidecar, and `index.html` into `spike/build/`.
- `tools/ctl.py`: runs JavaScript in the page, or saves a picture of the page, through the control socket of the host.

Outside this folder, `src/cli/tgk.ts` starts the host, and `src/cli/main.ts` and `src/cli/launch.ts` read `MDB_ENGINE`.

## Build

1. Run `pnpm install` in the worktree.
2. Run `pnpm build`. This builds the mdb command.
3. Run `node spike/build.mjs`. This builds the page and the sidecar.
4. Run `cargo build --release` in `spike/tgk-host`.
5. Download the tgk 0.2.0 release for your platform from the tgk releases page, and unpack it. Do not install it. Copy its folder `libexec/tgk/runtime` to `spike/runtime`. The file `spike/runtime/manifest.json` must exist. git ignores this folder.

The crate uses the git tag `v0.2.0` of tgk. The Ladybird runtime of release 0.2.0 is the only runtime that has a download. crates.io has only tgk 0.2.1.

## Run

Set `MDB_ENGINE=tgk`, and run the mdb command of this worktree in a terminal that has the kitty graphics protocol:

```sh
MDB_ENGINE=tgk XDG_STATE_HOME=<a folder for the test> node bin/mdb docs/showcase.md
```

Without `MDB_ENGINE=tgk`, mdb is the same as before. The mdb command does its usual work: it reads the arguments, it waits for the pane, and it opens a new pane for `--split` or for a command that has no terminal. The new pane also uses the tgk engine. Then the command starts the host in place of the daemon and Electron. Press `ctrl+q` to quit.

`--frames shared|file|inline` selects how tgk sends the frames. `--fps` sets the most frames in each second.

Environment variables:

| Variable            | Use                                                                             |
| ------------------- | ------------------------------------------------------------------------------- |
| `MDB_ENGINE`        | `tgk` selects this engine. Each other value selects pixel and Electron.         |
| `MDB_TGK_HOST`      | The path of `mdb-tgk-host`. The default is the build in `spike/tgk-host`.       |
| `TGK_LADYBIRD_HOST` | The path of `tgk-ladybird-host`. The default is the runtime in `spike/runtime`. |
| `MDB_TGK_SCALE`     | The device pixels for each CSS pixel, for example `2`. Then the scale is fixed. |
| `MDB_SPIKE_TRACE`   | A file for the trace of tgk.                                                    |
| `MDB_SPIKE_DEBUG`   | A folder for `host.log`, `sidecar.log`, `ladybird.log`, and the socket.         |
| `MDB_SPIKE_NO_CSP`  | Set it to `1` for `build.mjs` to remove the content security policy.            |

With `MDB_SPIKE_DEBUG=<folder>`:

```sh
python3 spike/tools/ctl.py <folder> eval 'document.title'
python3 spike/tools/ctl.py <folder> shot page.png
```

You can also start the host directly, with the arguments of `mdb` for a file or a folder. Then set `TGK_LADYBIRD_HOST`.

## What works

The file list and its filter, a document, links between documents, history, the outline, find with highlights, tabs, live reload, the task boxes, comments (the box, the sidebar, and an answer from `mdb comments reply`), the colors of the terminal, the terminal title, the mouse (click, wheel, and selection).

A later `mdb` command finds the pane and opens its document there: a file, a folder, or stdin (`mdb -`, `--title`), with `--new` and `--replace`. The sidecar writes the record of the pane and serves its control socket (`sidecar/publish.ts`), with the same files and messages as an Electron pane. It writes the record only after the page calls `window.mdb.ready()`.

**The place in the document.** Ladybird has no scroll anchoring. The page keeps the text at the top of the view in place itself (`src/page/keep-place.ts`) when the outline opens or closes, when the width changes, and after a live reload.

**Scale.** tgk takes the device pixel ratio from the cell size at the start: 2 for a cell of 23 pixels or more, or else 1. It does not change the ratio later, and it does not see a cell size that changes when the grid stays the same. Thus the host looks at the cell size each second, and gives Ladybird the ratio itself (`tgk-host/src/scale.rs`). Cells of two times the size are a display with a scale of 2, and cells of half the size are a display with a scale of 1. A font zoom has smaller steps, and does not change the scale of the page. Set `MDB_TGK_SCALE` if the first guess is wrong. This works only in a terminal that gives its size in pixels to the kernel (`TIOCGWINSZ`), as Rex does.

**Clipboard.** The copy buttons, `ctrl+c` and `cmd+c` with a selection, and the other copies of the page go to the terminal as OSC 52. Thus the text gets to the clipboard of the computer that shows the terminal. The host gives the text to tgk as if the page wrote to its clipboard, and tgk sends it in order with its frames. tgk does not copy more than 1 MiB, and shows a note. `ctrl+c` with no selection quits, as in mdb.

**Writes to the terminal.** tgk has no call for the title or for other sequences. The host waits until tgk has sent all its frames and the terminal has answered (`App::flush`), and only then writes. Thus the bytes cannot go into the middle of a frame.

## What does not work

- **Transparent background.** Ladybird paints its own color under a transparent page. The spike always uses the background color of the terminal.
- **Right-click menu.** The page gets the `contextmenu` event, but there is no menu.
- **Links to the web.** `openExternal` uses `rex open` only. Without Rex, it does nothing.
- **The daemon and resume.** Each pane has its own Ladybird and its own sidecar. The terminal cannot start the pane again.
- **Change of terminal colors.** The spike reads the colors one time, before tgk starts.
- **Linux, and macOS before 15.** Not tested. The runtime has builds for macOS arm64 and Linux x86-64 only.
