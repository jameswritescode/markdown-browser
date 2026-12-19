export const USAGE = `usage: mdb [file.md | folder | -] [options]
       mdb skill install
       mdb version

  mdb              browse the markdown files in this folder
  mdb <folder>     browse the markdown files in <folder>
  mdb <file.md>    open <file.md>
  mdb -            show the markdown on stdin
  … | mdb          show the markdown on stdin, if it comes within 5 seconds

options:
  --title <text>       name the stdin document; a later pipe with the same title updates it
  --solid              paint the terminal's background colour instead of a transparent page
  --heading <text>     go to the first heading that matches <text>
  --split <direction>  open mdb in a new pane: right, left, down, or up
  --size <fraction>    the size of the new pane, from 0.2 to 0.95
  --new                open a new pane, even if this terminal tab already shows mdb
  --replace            show the file in the mdb pane's current tab, not a new tab
  --fps <n>            draw at most <n> frames each second, from 1 to 240
  --frames <how>       send frames to the terminal as shared, file, or inline
  --present <how>      send each frame as full, patched, or animation

With no terminal on stdout (for example, in a coding agent's shell), mdb acts as if you
gave --split right. With --split, mdb opens the document in a new tab in this terminal
tab's mdb pane if there is one, and opens a new pane if there is not. If a tab already
shows the document, mdb goes to that tab. A folder opens its file list in a new tab.

MDB_FPS, MDB_FRAMES, and MDB_PRESENT set --fps, --frames, and --present. In Rex, the
default fps is 60.

One background process (the mdb daemon) shows all mdb panes. MDB_DAEMON=0 gives this
pane its own process.

mdb skill install    install the mdb skill for Claude Code and Codex
mdb version          show the version of mdb; --version and -v do the same
`;
