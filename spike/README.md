# tgk spike

This spike shows the real mdb page with [tgk](https://github.com/terminal-graphics/tgk) and Ladybird, without pixel and without Electron. It is an experiment. It is not a product.

## The parts

- `tgk-host/`: a Rust program. It opens the terminal with tgk, shows the page in a Ladybird surface, and moves messages between the page and the sidecar.
- `sidecar/sidecar.ts`: a Node program. It does the work of the mdb main process with the code in `src/core` and `src/main/watcher.ts`. It reads and writes JSON lines on stdio.
- `page/shim.js`: gives the page `window.mdb` and `window.pixel`. It sends each call to the host with `window.tgk.postMessage`.
- `build.mjs`: builds the page, the sidecar, and `index.html` into `spike/build/`.
- `tools/ctl.py`: runs JavaScript in the page, or saves a picture of the page, through the control socket of the host.

The spike changes no file in `src/`.

## Build

1. Run `pnpm install` in the worktree.
2. Run `node spike/build.mjs`.
3. Run `cargo build --release` in `spike/tgk-host`.
4. Download the tgk 0.2.0 release for your platform from the tgk releases page, and unpack it. Do not install it.

The crate uses the git tag `v0.2.0` of tgk. The Ladybird runtime of release 0.2.0 is the only runtime that has a download. crates.io has only tgk 0.2.1.

## Run

Run the host in a terminal that has the kitty graphics protocol:

```sh
TGK_LADYBIRD_HOST=<tgk folder>/libexec/tgk/runtime/Ladybird.app/Contents/MacOS/tgk-ladybird-host \
XDG_STATE_HOME=<a folder for the test> \
spike/tgk-host/target/release/mdb-tgk-host docs/showcase.md
```

The arguments are the arguments of `mdb` for a file or a folder. Press `ctrl+q` to quit.

Environment variables:

| Variable              | Use                                                                     |
| --------------------- | ----------------------------------------------------------------------- |
| `TGK_LADYBIRD_HOST`   | The path of `tgk-ladybird-host`. It is necessary.                       |
| `MDB_SPIKE_TRANSPORT` | `shm`, `file`, or `inline`. Without it, tgk selects the transport.      |
| `MDB_SPIKE_TRACE`     | A file for the trace of tgk.                                            |
| `MDB_SPIKE_DEBUG`     | A folder for `host.log`, `sidecar.log`, `ladybird.log`, and the socket. |
| `MDB_SPIKE_BUILD`     | The folder of the build. The default is `spike/build`.                  |
| `MDB_SPIKE_NO_CSP`    | Set it to `1` for `build.mjs` to remove the content security policy.    |

With `MDB_SPIKE_DEBUG=<folder>`:

```sh
python3 spike/tools/ctl.py <folder> eval 'document.title'
python3 spike/tools/ctl.py <folder> shot page.png
```

## What works

The file list and its filter, a document, links between documents, history, the outline, find with highlights, tabs, live reload, the task boxes, comments (the box, the sidebar, and an answer from `mdb comments reply`), the colors of the terminal, the terminal title, the mouse (click, wheel, and selection).

## What does not work

- **Transparent background.** Ladybird paints its own color under a transparent page. The spike always uses the background color of the terminal.
- **The place in the document.** Ladybird has no scroll anchoring. When text above the view changes (live reload, or the outline opens or closes), the text in the view moves.
- **Device pixel ratio.** tgk finds the ratio one time, at the start. If the cell size changes later, the page has the wrong scale. This occurs in a Rex pane that no window shows at the start.
- **Clipboard.** `navigator.clipboard` fails in the page. The host only writes a line to the log for a copy.
- **Right-click menu.** The page gets the `contextmenu` event, but there is no menu.
- **Links to the web.** `openExternal` uses `rex open` only. Without Rex, it does nothing.
- **Panes, the daemon, and resume.** There is no `--new`, no control socket, no registry, and no shared daemon. Each pane has its own Ladybird and its own sidecar.
- **Terminal title.** The host writes the title directly to the terminal. tgk has no call for it, and the bytes can go into the middle of a frame.
- **Change of terminal colors.** The spike reads the colors one time, before tgk starts.
- **Linux, and macOS before 15.** Not tested. The runtime has builds for macOS arm64 and Linux x86-64 only.
