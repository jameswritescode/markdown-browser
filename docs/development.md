# Develop mdb

To learn how mdb works, read [mdb architecture](architecture.md).

## Set up

1. Install the tools and the dependencies:

   ```sh
   mise install
   pnpm install
   ```

2. Run the checks:

   ```sh
   pnpm test:all
   pnpm typecheck
   pnpm lint
   pnpm format:check
   ```

3. Build and start mdb from the repository:

   ```sh
   pnpm live test/fixtures/docs
   ```

   This mdb has its own state, so the mdb panes that you have open do not change. Read [Live checks](testing.md#live-checks).

The `dist/` folder is not in git. `pnpm build` makes it.

### DevTools

The DevTools of the page are off. To turn them on for one pane, set `MDB_DEVTOOLS=1` on the `mdb` command that shows mdb in that pane. Then press F12 in the pane:

```sh
MDB_DEVTOOLS=1 pnpm live docs/showcase.md
```

mdb reads the variable from the environment of that command, so a daemon that runs already can show the pane. A pane that mdb opens with `--split` does not get the variable: the terminal starts that pane with its own environment.

## Install from a local copy

This install uses the code in your copy of the repository. The `mdb` command runs that code directly. It has the same name as the npm package, so it replaces an npm install with pnpm. To go back, install from npm again.

1. Make sure that the pnpm global bin folder is in your `PATH`. If it is not, run this command one time:

   ```sh
   pnpm setup
   ```

2. Get the repository and install the tools and the dependencies:

   ```sh
   git clone git@github.com:jameswritescode/markdown-browser.git
   cd markdown-browser
   mise install
   pnpm install
   ```

3. Build mdb and install the local copy:

   ```sh
   pnpm build
   pnpm add -g "$PWD"
   ```

After you change the code or get new commits, run `pnpm build` again. If the dependencies change, run `pnpm install` before `pnpm build`.

Usually, you do not need to install again. But if the `bin` path in `package.json` changes, the `mdb` command stops with `Cannot find module`. Run `pnpm add -g "$PWD"` again to correct it.

## Dependency updates

Dependabot opens pull requests each week for the npm packages and the GitHub Actions. `.github/dependabot.yml` has the settings. It groups the minor and patch updates of the dev dependencies into one pull request.

The build puts the markdown, highlight, and diagram packages into `dist/`, so they are dev dependencies too: a user who installs mdb does not need them. Only the packages that mdb loads when it runs are in `dependencies`: pixel and React. Dependabot does not put the packages of the build into the group, so each of their updates gets its own pull request.

The "Dependabot auto-merge" workflow turns on auto-merge for these updates:

- Patch updates.
- Minor updates, but not for packages that are at version 0.x. A 0.x minor update can break the API.

GitHub merges the pull request when CI passes. Review major updates and 0.x minor updates yourself.

Dependabot does not update `@zenbu-labs/pixel`. pixel 0.2.10 and later finds Rex itself and does not use the mdb Rex host. Update pixel by hand and test it in Rex.

Auto-merge needs two repository settings:

- "Allow auto-merge" in the general settings.
- A rule for `main` that requires the `checks` status check. Without a required check, GitHub cannot wait for CI, and auto-merge does not work.

## Publish a release

Publish only from `main`.

1. Change the version and make a tag:

   ```sh
   pnpm version patch
   ```

   Use `minor` or `major` for larger changes.

2. Push the commit and the tag:

   ```sh
   git push --follow-tags
   ```

   The "Publish" workflow runs the checks of the "CI" workflow, on macOS and on Linux. If they pass, it publishes the package. It stops before the checks if the tag is not on `main`, or if the tag does not agree with the version in `package.json`.

The workflow publishes to npm as a trusted publisher, so it needs no token. The package settings on npmjs.com must name this repository and `publish.yml` as the trusted publisher.

You can also publish from your computer. You must be logged in to npm with an account that can publish `@jamesnewton/mdb`. Run `npm login` one time. On `main`, run:

```sh
pnpm publish
```

`pnpm publish` builds `dist/` before it publishes. It stops if you are not on `main`, or if you have changes that are not committed.

### The first release on npm

npm lets you add a trusted publisher only to a package that exists. So publish the first release from your computer:

1. On `main`, change the version with `pnpm version` and publish with `pnpm publish`.
2. On npmjs.com, open the settings of the package. Add a trusted publisher: GitHub Actions, this repository, and the workflow `publish.yml`.
3. Push the commit and the tag with `git push --follow-tags`. The workflow fails at the publish step, because the version is already on npm. This is correct for the first release only.

## Test tools

For the full guide, read [Testing mdb](testing.md).

- `pnpm test:page` builds mdb, then runs the page tests in `test/page/`. A page test opens the mdb page in an offscreen window, pushes keys, and checks the page.
- `pnpm test:smoke` builds mdb, then starts it in a pseudo-terminal, with the daemon and with its own Electron. It makes sure that mdb draws, stays open, and writes no errors to its logs. It also kills and upgrades a daemon, and makes sure that the panes come back. `pnpm smoke [file or folder]` runs one smoke test and prints what it found.
