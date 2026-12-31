// Sets up the tgk engine of mdb: gets the Ladybird runtime, and builds mdb, the page, the sidecar,
// and the host. You can run it again: it gets the runtime only one time.
// Usage: node spike/setup.mjs
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createWriteStream,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir, release } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { cargoProblem, missingLibraries, releaseFor, TGK_VERSION } from "./tools/platform.mts";

const spike = dirname(fileURLToPath(import.meta.url));
const root = join(spike, "..");
const runtime = join(spike, "runtime");
const RELEASE = `https://github.com/terminal-graphics/tgk/releases/download/v${TGK_VERSION}`;
/** What the runtime needs of Ubuntu and Debian. A server does not have all of them. */
const PACKAGES =
  "libatomic1 libdrm2 libpipewire-0.3-0t64 libpulse0 libvulkan1 fontconfig-config fonts-liberation2 ca-certificates";

function stop(problem) {
  console.error(`setup: ${problem}`);
  process.exit(1);
}

function outputOf(command, args, env = process.env) {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env,
    });
  } catch {
    return null;
  }
}

/** The manifest of a runtime that has all its files. Null when a file is missing. */
function completeRuntime(folder) {
  try {
    const manifest = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
    if (manifest.host_version !== TGK_VERSION) return null;
    const complete = manifest.files.every(
      ({ path, size }) => size === undefined || statSync(join(folder, path)).size === size,
    );
    return complete ? manifest : null;
  } catch {
    return null;
  }
}

async function download(url) {
  const response = await fetch(url).catch((error) =>
    stop(`cannot get ${url}: ${error.cause ?? error}`),
  );
  if (!response.ok) stop(`cannot get ${url}: HTTP ${response.status}`);
  return response;
}

async function getRuntime({ file, folder }) {
  // In spike/, so that the last step is a rename on the same disk.
  const temporary = mkdtempSync(join(spike, "runtime-"));
  try {
    const sums = await (await download(`${RELEASE}/SHA256SUMS`)).text();
    const expected = sums
      .split("\n")
      .map((line) => line.trim().split(/\s+/))
      .find(([, name]) => name === file)?.[0];
    if (!expected) throw new Error(`SHA256SUMS of the release does not name ${file}`);

    console.log(`Getting ${file} (about 90 MB)`);
    const archive = join(temporary, file);
    const response = await download(`${RELEASE}/${file}`);
    const hash = createHash("sha256");
    await pipeline(
      Readable.fromWeb(response.body),
      async function* (chunks) {
        for await (const chunk of chunks) {
          hash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(archive),
    );
    const found = hash.digest("hex");
    if (found !== expected) throw new Error(`${file} has the SHA-256 ${found}, not ${expected}`);

    const inside = `${folder}/libexec/tgk/runtime`;
    if (file.endsWith(".zip"))
      execFileSync("unzip", ["-q", archive, `${inside}/*`, "-d", temporary], { stdio: "inherit" });
    else execFileSync("tar", ["-xzf", archive, "-C", temporary, inside], { stdio: "inherit" });
    const unpacked = join(temporary, inside);
    if (!completeRuntime(unpacked)) throw new Error(`${file} does not have all the runtime files`);
    rmSync(runtime, { recursive: true, force: true });
    renameSync(unpacked, runtime);
  } catch (error) {
    rmSync(temporary, { recursive: true, force: true });
    stop(error instanceof Error ? error.message : String(error));
  }
  rmSync(temporary, { recursive: true, force: true });
}

/** On Linux, says which system libraries the runtime does not find. */
function checkLibraries() {
  if (process.platform !== "linux") return;
  const programs = join(runtime, "libexec");
  const output = readdirSync(programs)
    .map((name) => outputOf("ldd", [join(programs, name)]) ?? "")
    .join("\n");
  const missing = missingLibraries(output);
  if (missing.length)
    stop(
      `the system does not have ${missing.join(", ")}. On Ubuntu or Debian, run: sudo apt-get install -y ${PACKAGES}`,
    );
}

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 18)) stop(`mdb needs Node 24, not ${process.version}.`);
const wanted = releaseFor({
  platform: process.platform,
  arch: process.arch,
  osRelease: release(),
  glibc: process.report.getReport().header.glibcVersionRuntime ?? null,
});
if ("problem" in wanted) stop(wanted.problem);
if (!existsSync(join(root, "node_modules", "esbuild")))
  stop("the packages of mdb are not installed. Run: pnpm install");
// A shell that started before rustup does not have its folder on the PATH.
const env = {
  ...process.env,
  PATH: [process.env.PATH, join(homedir(), ".cargo", "bin")].filter(Boolean).join(delimiter),
};
const cargo = cargoProblem(outputOf("cargo", ["--version"], env));
if (cargo) stop(cargo);
if (!outputOf("cc", ["--version"]))
  stop(
    process.platform === "darwin"
      ? "there is no C compiler to link the host. Run: xcode-select --install"
      : "there is no C compiler to link the host. On Ubuntu or Debian, run: sudo apt-get install -y build-essential",
  );

if (completeRuntime(runtime)) console.log("The Ladybird runtime is there already");
else await getRuntime(wanted);
checkLibraries();

const run = (command, args, cwd) => {
  console.log(`${command} ${args.join(" ")}`);
  try {
    execFileSync(command, args, { cwd, stdio: "inherit", env });
  } catch {
    stop(`${command} ${args.join(" ")} failed`);
  }
};
run(process.execPath, [join(root, "scripts", "build.mjs")], root);
run(process.execPath, [join(spike, "build.mjs")], root);
run("cargo", ["build", "--release", "--locked"], join(spike, "tgk-host"));

// The path of a socket has a limit of about 100 characters, so the state folder is a short one.
console.log(`
The tgk engine is ready. Run mdb with it, in a terminal with the kitty graphics protocol:

  MDB_ENGINE=tgk XDG_STATE_HOME="$HOME/.mdb-tgk" node ${join(root, "bin", "mdb")} ${join(root, "docs", "showcase.md")}
`);
