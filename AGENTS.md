# AGENTS.md

Instructions for coding agents that work in this repository.

## The project

mdb is a markdown browser for the terminal. It is an Electron app that draws into the terminal with the kitty graphics protocol, through the [pixel](https://github.com/zenbu-labs/terminal-browser/tree/main/pixel) library. It targets macOS. Users also install it on Linux, so CI makes sure that it starts there.

Read these documents before you change code:

- [README.md](README.md): what mdb does, install, and a quick start.
- [docs/development.md](docs/development.md): set up, the checks, and releases.
- [docs/architecture.md](docs/architecture.md): the CLI, the main process, and the page, and how they work together.
- [docs/testing.md](docs/testing.md): unit tests, page tests, the smoke test, and live checks.
- [docs/usage.md](docs/usage.md): the user guide.

## Tools

- Use mise for tool versions (`mise.toml`: Node 24, pnpm 12.6.0). Run `mise install` once.
- Use pnpm. Do not use npm or yarn.
- `pnpm-workspace.yaml` sets `sideEffectsCache: false`. Do not remove it: with the cache, pnpm copies pixel's Electron without its links, and macOS says that "Electron is damaged".
- Lint with oxlint and format with oxfmt. Do not add ESLint or Prettier.

## Commands

| Command             | Use                                                             |
| ------------------- | --------------------------------------------------------------- |
| `pnpm build`        | Builds `dist/` with esbuild. `dist/` is not in git.             |
| `pnpm test`         | Unit tests (vitest).                                            |
| `pnpm test:page`    | Builds, then runs the page tests in `test/page/` (vitest).      |
| `pnpm test:smoke`   | Builds, then starts the real mdb in a pseudo-terminal.          |
| `pnpm test:all`     | Runs the unit tests, the page tests, and the smoke tests.       |
| `pnpm typecheck`    | TypeScript.                                                     |
| `pnpm lint`         | oxlint.                                                         |
| `pnpm format`       | Formats all files with oxfmt. `pnpm format:check` only checks.  |
| `pnpm smoke [path]` | Runs one smoke test on a file or folder, and prints the result. |
| `pnpm smoke:linux`  | Installs mdb on Linux in a container, and runs the smoke test.  |
| `pnpm stress`       | Crashes and upgrades the mdb daemon of 6 panes, 6 times.        |
| `pnpm live …`       | Builds, then runs your copy of mdb with its own state.          |

Before you commit, these must pass:

```sh
pnpm test:all && pnpm typecheck && pnpm lint && pnpm format:check
```

Run `pnpm smoke:linux` too when you change how mdb starts Electron, or the package.

## How to work

- **Work in a git worktree.** Do not change files, change the branch, or run `pnpm build` in the main copy of the repository. Other agents can work in the repository at the same time. The `mdb` command of a developer can also run the code of the main copy (see "Install from a local copy" in [docs/development.md](docs/development.md)): a build there changes the mdb that the developer uses. Make a worktree with its own branch for each task, and run `pnpm install` in it. If [worktrunk](https://worktrunk.dev) is installed (the `wt` command), use it. It puts the worktree in the folder that the user set, and prints the path:

  ```sh
  git fetch origin
  wt switch --create <branch> --base origin/main --no-cd
  ```

  If `wt` is not installed, use git:

  ```sh
  git fetch origin
  git worktree add ../markdown-browser-<task> -b <branch> origin/main
  ```

  If the main copy is not on `main`, or has changes that are not yours, leave it as it is, and tell the user.

- **Write the test first.** For logic, write a unit test. For page behavior, write a page test in `test/page/`. Run it, and see it fail for the correct reason before you change the code. [docs/testing.md](docs/testing.md) tells you how.
- **Look at the page.** After a page change, look at the screenshots in `build/page/`. An `expect` value does not show if the page looks wrong.
- **Check terminal behavior live.** The page tests do not use the terminal. For new panes, the `mdb` command that finds an open pane, terminal keys, and the right-click menu, test by hand with `pnpm live`. It takes the arguments of `mdb`, for example `pnpm live docs/showcase.md --new`. After you change the code, use `--new`: only a new pane moves the open panes of `pnpm live` to the new build.
- **Do not run your copy of mdb with the state of the user.** `pnpm live` gives each worktree its own state folder and its own daemon. If you run `node bin/mdb` without a separate `XDG_STATE_HOME`, a new pane moves all the open panes of the user to your build. Close only the panes that you opened. Do not stop the mdb daemon of the user: it shows the panes of other sessions too.
- **Keep the layers apart.**
  - `src/shared` has no Node, no Electron, and no DOM. It imports only from `src/shared`, and it imports no packages. All the parts use it.
  - `src/core` has no Electron and no DOM. It can use Node. It imports only from `src/core` and `src/shared`. The CLI and the main process both use it.
  - `src/page` has no Node access. It imports only from `src/page` and `src/shared`. It asks the main process only through the `window.mdb` bridge (`MdbBridge` in `src/shared/bridge.ts`), and the main process asks it only through `window.mdbRemote` (`MdbRemote` in `src/shared/remote.ts`).
  - Each message between two processes has one declaration in `src/shared`, and a guard where it comes in as JSON. Do not write a channel name or a message shape a second time. Read "The contracts" in [docs/architecture.md](docs/architecture.md).
  - `src/cli` and `src/main` do not import from each other, and do not import from `src/page`.
  - oxlint checks these rules (`overrides` in `.oxlintrc.json`), so `pnpm lint` fails when an import breaks them. If the page and a Node part need the same logic, put it in `src/shared`. Read "The layers" in [docs/architecture.md](docs/architecture.md).
  - If page code has logic that you can test alone, put it in its own module without DOM calls, for example `src/page/tab-route.ts`.
- **Remember that the page has many tabs.** Each tab has a finder and a reader, and all of them are in the page at the same time. Read the "Tabs" part of the architecture document. A new part of a finder or a reader obeys these rules:
  - Do not add a `keydown` listener. Give the part an `onKey(event)` that returns `true` when it used the key, and call it from the `onKey` of its owner, at the correct place in the order. If the part has a text field, give it a `fieldKey(event)` too. The only key listener is in `src/page/tabs.ts`, and it gives a key only to the front tab.
  - Do not use `CSS.highlights`. Give the ranges to the `Highlights` of the tab (`paint` in `src/page/highlights.ts`). They show only while the tab is in front. oxlint refuses `CSS.highlights` in other files.
  - Use `isActive()` only to know if the user sees the tab, for example to mark a change as seen.
  - Look up elements in the element of the part, not in `document`. A different tab can have an element with the same id.
- **Keep the agent skill up to date.** When you change the `mdb` command, its options, or what it prints, also change `skill/SKILL.md`, the `USAGE` text in `src/cli/usage.ts`, and `docs/usage.md` (the command and key reference). Change the README too if its quick start changes. The skill tells other agents how to use mdb.

## Documentation

- Write the documents in `docs/`, the README, and the skill in ASD-STE100 (Simplified Technical English), where possible: short sentences, active voice, one instruction in each sentence, and simple words.
- `docs/superpowers/` is for local planning files (designs and plans). It is in `.gitignore`. Do not commit it.
- When you change how mdb works, update `docs/architecture.md`. When you change a test tool, update `docs/testing.md`.

## Code style

- TypeScript, strict. Match the code around your change.
- Use few comments. Write a comment only to say why, when the code cannot say it. Use `/** … */` on exported functions and types when the name does not tell the full story.
- Do not add a dependency if a few lines of code can do the job.
- If you copy code from another project, check that its license allows it. Add a comment at the top of the file that names the source and its license, and add the license text to `THIRD_PARTY_NOTICES.md`.

## Commits

- Write the subject as a short sentence in the imperative, with a capital letter and no period, for example `Keep the file list up to date when docs are added or removed`. Do not use prefixes such as `feat:`.
- In the body, tell what changed for the user, and why.
- Work on a branch, in a worktree. The maintainer squash-merges pull requests into `main`.

## Releases

mdb is a public package on npm: `@jamesnewton/mdb`. A `v*` tag on `main` starts `.github/workflows/publish.yml`. The tag must agree with the version in `package.json`. [docs/development.md](docs/development.md) has the steps. Do not publish or push tags unless the user asks.
