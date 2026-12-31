type Env = Record<string, string | undefined>;

/**
 * True when a developer asked for the DevTools of the page, with `MDB_DEVTOOLS=1`. `pane` is the
 * environment of the `mdb` command of the pane. The daemon gets it for each pane, and its own
 * environment (`own`) is that of the command that started it.
 */
export function devtoolsOn(pane: Env | undefined, own: Env): boolean {
  return (pane ?? own).MDB_DEVTOOLS === "1";
}
