// Starts many mdb panes at once in pseudo-terminals, and then crashes and upgrades their daemon
// again and again. After each step, all the panes must come back in one new daemon, with their
// ids and their tabs, and with no files left behind. Uses its own state folder, so it never uses
// the daemon of your panes. Usage: node scripts/stress.mjs [--panes <n>] [--rounds <n>]
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sendControl } from "../src/core/control.ts";
import { listInstances } from "../src/core/registry.ts";
import { stdinKey } from "../src/core/stdin.ts";
import { listWaiting } from "../src/core/waiting.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const option = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? fallback : Number(process.argv[at + 1]);
};
const PANES = option("--panes", 6);
const ROUNDS = option("--rounds", 6);
const outDir = join(root, "build", "stress");
const state = join(outDir, "state");
const instances = join(state, "mdb", "instances");
const daemonSock = join(state, "mdb", "daemon.sock");
const stateEnv = { XDG_STATE_HOME: state };

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) =>
      !name.startsWith("REX_") &&
      !name.startsWith("HERDR_") &&
      !name.startsWith("TERM_PROGRAM") &&
      name !== "MDB_DAEMON",
  ),
);
Object.assign(env, stateEnv, { PIXEL_SKIP_GRAPHICS_CHECK: "1" });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const started = Date.now();
const at = () => `${((Date.now() - started) / 1000).toFixed(1)}s`.padStart(7);
const log = (line) => console.log(`${at()} ${line}`);
const problems = [];
const problem = (line) => {
  problems.push(line);
  log(`PROBLEM: ${line}`);
};

let ptys = 0;
/** Runs a shell command in a new pseudo-terminal of 120x40. */
const pty = (command) => {
  const out = join(outDir, `pty-${ptys++}.out`);
  const child = spawn("script", ["-q", out, "sh", "-c", `stty cols 120 rows 40; ${command}`], {
    stdio: "ignore",
    detached: true,
    env,
  });
  child.out = out;
  return child;
};
/** Logs what the mdb of each pane command that stopped printed. */
const logStopped = (children) => {
  for (const child of children.filter((found) => found.exitCode !== null)) {
    const text = existsSync(child.out) ? readFileSync(child.out, "utf8") : "";
    const lines = text.split(/\r?\n/).filter((line) => line.includes("mdb: "));
    log(
      `  ${basename(child.out)} stopped (${child.exitCode}): ${lines.join(" | ") || "no mdb line"}`,
    );
  }
};
const mdb = `node '${join(root, "bin", "mdb.js")}'`;
const docs = ["docs/usage.md", "docs/architecture.md", "docs/testing.md", "README.md"];
const paneCommand = (i) =>
  i % 3 === 2
    ? `printf '# Pipe ${i}\\n\\nFrom a pipe.\\n' | ${mdb} --title 'Pipe ${i}'`
    : i % 3 === 1
      ? `${mdb} '${join(root, "docs")}'`
      : `${mdb} '${join(root, docs[(i / 3) % docs.length])}'`;

const records = () => listInstances(stateEnv);
const daemons = () => {
  let lines = "";
  try {
    lines = execFileSync("pgrep", ["-f", daemonSock], { encoding: "utf8" });
  } catch {}
  // Chromium helpers have the same command line, with a --type option.
  return lines
    .split("\n")
    .filter(Boolean)
    .map(Number)
    .filter(
      (pid) => !execFileSync("ps", ["-o", "command=", "-p", String(pid)]).includes("--type="),
    );
};
const leftovers = () =>
  existsSync(instances)
    ? readdirSync(instances).filter((name) =>
        /\.(waiting|gone|stale|tmp)$|\.queue\.sock$/.test(name),
      )
    : [];

/** Waits until `count` panes are registered in one daemon that is not `old`. */
async function settle(count, old, ms = 60_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const found = records();
    const pids = [...new Set(found.map((record) => record.pid))];
    if (found.length === count && pids.length === 1 && pids[0] !== old) return pids[0];
    await sleep(100);
  }
  const found = records();
  problem(
    `expected ${count} panes in one new daemon; found ${found.length} in ${[...new Set(found.map((r) => r.pid))].join(",") || "none"}`,
  );
  return null;
}

const idOf = (record) => basename(record.socket, ".sock");
const markerTitle = (id) => `Marker ${id}`;
const marker = (record, text) => ({
  cmd: "open",
  path: stdinKey(markerTitle(idOf(record))),
  root,
  heading: null,
  mode: "tab",
  content: {
    key: stdinKey(markerTitle(idOf(record))),
    text: `# ${markerTitle(idOf(record))}\n\n${text}\n`,
    title: markerTitle(idOf(record)),
  },
});

/** Checks the panes after a step: their ids, their marker tabs, one daemon, no files left. */
async function check(step, ids, paneTtys) {
  const found = records();
  const now = found.map(idOf).sort();
  if (now.join(" ") !== [...ids].sort().join(" "))
    problem(`${step}: pane ids changed: ${now.join(" ")}, expected ${[...ids].sort().join(" ")}`);
  const replies = await Promise.all(
    found.map((record) =>
      sendControl(record.socket, marker(record, `After ${step}.`)).then(
        (reply) => reply.result ?? reply.error,
        (error) => error.message,
      ),
    ),
  );
  const lost = found.filter((_, i) => replies[i] !== "updated");
  if (lost.length)
    problem(
      `${step}: the marker tab is gone in ${lost.map(idOf).join(", ")} (${replies.join(", ")})`,
    );
  const running = daemons();
  if (running.length !== 1)
    problem(`${step}: ${running.length} daemons run: ${running.join(", ")}`);
  const dead = paneTtys.filter((child) => child.exitCode !== null).length;
  if (dead) {
    problem(`${step}: ${dead} pane commands stopped`);
    logStopped(paneTtys);
  }
  // Give the files of a step a moment to go. An mdb command removes the files of a stopped mdb.
  await sleep(500);
  listWaiting(stateEnv);
  const left = leftovers();
  if (left.length) {
    problem(`${step}: files left in the instance folder: ${left.join(" ")}`);
    const ps = (pid) => {
      try {
        return execFileSync("ps", ["-o", "stat=,etime=,command=", "-p", String(pid)], {
          encoding: "utf8",
        }).trim();
      } catch {
        return "(no process)";
      }
    };
    for (const name of left.filter((name) => name.endsWith(".waiting"))) {
      const record = readFileSync(join(instances, name), "utf8");
      log(`  ${name}: ${record} ${ps(JSON.parse(record).pid)}`);
    }
    // A queue socket with no waiting record: tell if its mdb still runs, and when the file came.
    for (const name of left.filter((name) => name.endsWith(".queue.sock"))) {
      const made = statSync(join(instances, name)).mtime.toISOString();
      log(`  ${name}: made ${made}, ${ps(name.split(".")[0])}`);
    }
  }
  if (existsSync(`${daemonSock}.starting`)) problem(`${step}: the start lock is left`);
  log(`${step}: ${found.length} panes, tabs kept: ${found.length - lost.length}/${found.length}`);
}

const kill = (pid) => {
  try {
    process.kill(pid, "SIGKILL");
  } catch {}
};

/** Makes the build newer, and starts one more pane: its CLI makes the daemon hand over. */
async function upgrade(daemon, count) {
  const bundle = join(root, "dist", "main", "main.js");
  const later = new Date(Date.now() + 1000);
  utimesSync(bundle, later, later);
  const trigger = pty(`${mdb} '${join(root, "docs", "usage.md")}'`);
  const next = await settle(count + 1, daemon);
  try {
    process.kill(-trigger.pid, "SIGHUP");
  } catch {}
  return next;
}

log(`starting ${PANES} panes at the same time`);
const panes = Array.from({ length: PANES }, (_, i) => pty(paneCommand(i)));
let daemon = await settle(PANES, null);
if (daemon === null) {
  for (const name of leftovers().filter((name) => name.endsWith(".waiting")))
    log(`  ${name}: ${readFileSync(join(instances, name), "utf8")}`);
  const daemonLog = join(state, "mdb", "daemon.log");
  if (existsSync(daemonLog))
    for (const line of readFileSync(daemonLog, "utf8").split("\n").slice(-15))
      log(`  log: ${line}`);
} else {
  const ids = records().map(idOf);
  await Promise.all(
    records().map((record) => sendControl(record.socket, marker(record, "First."))),
  );
  // The snapshots come once a second.
  await sleep(2500);
  await check("start", ids, panes);

  // At most 2 crashes in 60 seconds: the panes close at the third.
  const crashes = [];
  const crashAllowed = () => crashes.filter((time) => Date.now() - time < 60_000).length < 2;
  const plan = ["crash", "upgrade", "double crash", "upgrade", "crash", "upgrade"];
  for (let round = 0; round < ROUNDS && daemon !== null; round++) {
    const step = plan[round % plan.length];
    if (step !== "upgrade") {
      const needed = step === "double crash" ? 0 : 1;
      while (crashes.filter((time) => Date.now() - time < 60_000).length > needed) await sleep(500);
    }
    log(`round ${round + 1}: ${step}`);
    if (step === "upgrade") daemon = await upgrade(daemon, PANES);
    else {
      kill(daemon);
      crashes.push(Date.now());
      if (step === "double crash") {
        // Crash again while the panes come back: some are in a restore.
        const deadline = Date.now() + 30_000;
        let next;
        while (Date.now() < deadline && !(next = records().find((r) => r.pid !== daemon)))
          await sleep(20);
        await sleep(150);
        if (next && crashAllowed()) {
          kill(next.pid);
          crashes.push(Date.now());
          daemon = next.pid;
        }
      }
      daemon = await settle(PANES, daemon);
    }
    if (daemon === null) {
      logStopped(panes);
      break;
    }
    await sleep(2500);
    await check(`round ${round + 1} (${step})`, ids, panes);
    await Promise.all(
      records().map((record) => sendControl(record.socket, marker(record, `Round ${round + 1}.`))),
    );
  }
}

log("closing all panes");
for (const child of panes)
  try {
    process.kill(-child.pid, "SIGHUP");
  } catch {}
const idleBy = Date.now() + 25_000;
while (daemons().length && Date.now() < idleBy) await sleep(500);
if (daemons().length) problem("the daemon did not quit after the last pane closed");
// Stop what is left, so that a failed run leaves nothing behind.
try {
  execFileSync("pkill", ["-f", daemonSock]);
} catch {}

const daemonLog = join(state, "mdb", "daemon.log");
const errors = (existsSync(daemonLog) ? readFileSync(daemonLog, "utf8") : "")
  .split("\n")
  .filter((line) => /uncaught|exception|TypeError|ReferenceError/i.test(line));
if (errors.length) problem(`${errors.length} errors in the daemon log, for example: ${errors[0]}`);

console.log(problems.length ? `\n${problems.length} problems` : "\nno problems");
process.exit(problems.length ? 1 : 0);
