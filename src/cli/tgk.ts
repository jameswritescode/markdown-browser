import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Render, StartOptions } from "../shared/types.ts";
import type { RunningPane } from "./daemon-client.ts";
import { PACKAGE_ROOT } from "./paths.ts";
import { fail } from "./report.ts";

/**
 * True when the user asks for the experimental engine, which shows the page with tgk and Ladybird
 * in place of pixel and Electron. The engine is in `spike/`.
 */
export function usesTgk(env: NodeJS.ProcessEnv): boolean {
  return env.MDB_ENGINE === "tgk";
}

interface Files {
  exists(path: string): boolean;
  read(path: string): string;
}

const DISK: Files = { exists: existsSync, read: (path) => readFileSync(path, "utf8") };

/** The command that shows mdb with the tgk engine of the package in `root`, or what is missing. */
export function tgkCommand(
  root: string,
  start: StartOptions,
  render: Render,
  env: NodeJS.ProcessEnv,
  files: Files = DISK,
): { binary: string; args: string[]; env: Record<string, string> } | { problem: string } {
  const spike = join(root, "spike");
  const missing = (what: string) => ({
    problem: `mdb: the tgk engine has no ${what}. Refer to spike/README.md`,
  });
  const binary = env.MDB_TGK_HOST || join(spike, "tgk-host", "target", "release", "mdb-tgk-host");
  if (!files.exists(binary)) return missing(`host at ${binary}`);
  const build = join(spike, "build");
  if (!files.exists(join(build, "page", "index.html"))) return missing(`page in ${build}`);
  const added: Record<string, string> = { MDB_SPIKE_BUILD: build };
  if (!env.TGK_LADYBIRD_HOST) {
    // tgk finds only a runtime next to its own program. The runtime of the spike is in the package.
    const runtime = join(spike, "runtime");
    let host: string | null = null;
    try {
      const manifest = JSON.parse(files.read(join(runtime, "manifest.json"))) as { host?: string };
      if (typeof manifest.host === "string") host = join(runtime, manifest.host);
    } catch {}
    if (!host || !files.exists(host)) return missing(`Ladybird runtime in ${runtime}`);
    added.TGK_LADYBIRD_HOST = host;
  }
  if (render.fps !== null) added.MDB_TGK_FPS = String(render.fps);
  if (render.frames !== null) added.MDB_TGK_TRANSPORT = render.frames;
  return { binary, args: [JSON.stringify(start)], env: added };
}

/**
 * Shows mdb in this pane with the tgk engine (MDB_ENGINE=tgk). `keys` is the stdin of the host,
 * for a host that reads keys from it. `tty` is the terminal device of the pane, for its record.
 */
export function startTgk(
  start: StartOptions,
  render: Render,
  keys: "inherit" | number,
  tty: string | null,
  env: NodeJS.ProcessEnv,
): RunningPane | number {
  const command = tgkCommand(PACKAGE_ROOT, start, render, env);
  if ("problem" in command) return fail(command.problem);
  const child = spawn(command.binary, command.args, {
    stdio: [keys, "inherit", "inherit"],
    // The sidecar of the host runs with the Node of this CLI: a new pane can have no `node`.
    env: {
      ...env,
      ...command.env,
      MDB_TGK_NODE: process.execPath,
      ...(tty && { MDB_TGK_TTY: tty }),
    },
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(signal, () => child.kill(signal));
  return {
    exited: new Promise<number>((done) => {
      child.on("error", (error) =>
        done(fail(`mdb: the tgk engine did not start: ${error.message}`)),
      );
      child.on("exit", (code, signal) => done(code ?? (signal ? 128 : 0)));
    }),
    stopped: () => child.exitCode !== null || child.signalCode !== null,
    stop: () => child.kill("SIGTERM"),
    byUser: () => false,
    openedAt: null,
  };
}
