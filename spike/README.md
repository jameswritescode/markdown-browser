# tgk spike

This spike shows the real mdb page with [tgk](https://github.com/terminal-graphics/tgk) and Ladybird, without pixel and without Electron. It is an experiment. It is not a product.

## The parts

- `tgk-host/`: a Rust program. It opens the terminal with tgk, shows the page in a Ladybird surface, and moves messages between the page and the sidecar.
- `sidecar/sidecar.ts`: a Node program. It does the work of the mdb main process with the code in `src/core` and `src/main/watcher.ts`. It reads and writes JSON lines on stdio.
- `page/shim.js`: gives the page `window.mdb` and `window.pixel`. It sends each call to the host with `window.tgk.postMessage`.
- `build.mjs`: builds the page, the sidecar, and `index.html` into `spike/build/`.
- `setup.mjs`: gets the Ladybird runtime and builds all the parts. `tools/platform.mts` has its rules.
- `tools/ctl.py`: runs JavaScript in the page, or saves a picture of the page, through the control socket of the host.

Outside this folder, `src/cli/tgk.ts` starts the host, and `src/cli/main.ts` and `src/cli/launch.ts` read `MDB_ENGINE`.

## Set up

You need:

- A Mac with Apple silicon and macOS 15 or later, or Linux on x86-64 with glibc 2.39 or later (Ubuntu 24.04, Debian 13). The Ladybird runtime of tgk has no build for other machines.
- Node 24 and pnpm 12.6.0. `mise install` installs the two.
- Rust 1.100 or later, from [rustup.rs](https://rustup.rs), and a C compiler for the linker.

Then run these commands in the folder of the repository:

```sh
pnpm install
node spike/setup.mjs
```

The setup gets the Ladybird runtime from the tgk release 0.2.0 (about 90 MB), and checks its SHA-256. It puts the runtime in `spike/runtime`, which git ignores. Then it builds mdb, the page, the sidecar, and the host, and prints the command that runs mdb. If something is missing, it stops and says what. After you change the code, run it again: it does not get the runtime again.

The crate uses the git tag `v0.2.0` of tgk, because the crate and the runtime must have the same version.

### On a Linux machine

For a new Ubuntu 24.04 machine:

```sh
sudo apt-get update
sudo apt-get install -y git curl build-essential python3 \
  libatomic1 libdrm2 libpipewire-0.3-0t64 libpulse0 libvulkan1 \
  fontconfig-config fonts-liberation2 ca-certificates
curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal
curl -fsSL https://mise.run | sh
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"

git clone --branch tgk-spike https://github.com/jameswritescode/markdown-browser.git
cd markdown-browser
mise trust && mise install
export PIXEL_SKIP_DOWNLOAD=1
mise exec -- pnpm install
mise exec -- node spike/setup.mjs
```

`PIXEL_SKIP_DOWNLOAD=1` leaves out the Electron of pixel, which this engine does not use. Without it, mdb with pixel also works in this folder, but the install needs `unzip`.

Ladybird needs no display. Start mdb in a terminal with the kitty graphics protocol that is connected to the machine: a Rex pane of a Rex server on that machine, or `ssh` from Ghostty or kitty.

```sh
MDB_ENGINE=tgk XDG_STATE_HOME="$HOME/.mdb-tgk" mise exec -- node bin/mdb docs/showcase.md
```

## Run

Set `MDB_ENGINE=tgk`, and run the mdb command of this folder in a terminal that has the kitty graphics protocol:

```sh
MDB_ENGINE=tgk XDG_STATE_HOME="$HOME/.mdb-tgk" node bin/mdb docs/showcase.md
```

With its own `XDG_STATE_HOME`, mdb does not see the panes and the comments of your usual mdb. The path of a control socket has a limit of about 100 characters, so use a short folder. CAUTION: do not run `node bin/mdb` of this folder without `MDB_ENGINE=tgk` and with your usual state. Then a new pane moves your open mdb panes to this build.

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

## Test it over a network

With Rex, mdb runs next to the Rex server, and the Rex app can be on a different computer, for example over Tailscale:

1. Set up the engine on the computer that has the Rex server.
2. Connect the Rex app of the other computer to that server, and run mdb in a pane.
3. Scroll a long document, open the outline, and click a copy button. The text must be on the clipboard of the computer that you use.
4. Run mdb again with `--frames inline`, and compare. By default, tgk gives the pixels to the Rex server in shared memory, and Rex compresses them. With `inline`, tgk compresses them itself, and sends only what changed.
5. Press `F12` for the frame rate, the scale, and the transport.

Over `ssh`, tgk finds that it cannot share memory with the terminal, and sends the pixels inline.

## Test it without a terminal

`python3 spike/tools/smoke.py <output folder>` starts mdb in a pseudo-terminal, and answers the questions of tgk. It opens two documents, saves a picture of the page, and quits. With `--remote`, it does not take shared memory. `.github/workflows/tgk-spike.yml` runs it on Linux.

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
- **The daemon and resume.** Each pane has its own Ladybird and its own sidecar. The terminal cannot start the pane again.
- **Change of terminal colors.** The spike reads the colors one time, before tgk starts.
- **Other machines.** There is no Ladybird runtime for Macs with Intel, Linux on arm64, and Linux with an older glibc.
