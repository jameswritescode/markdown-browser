/** The tgk release that has the Ladybird runtime. It must agree with `tgk-host/Cargo.toml`. */
export const TGK_VERSION = "0.2.0";

export interface Machine {
  platform: string;
  arch: string;
  /** The version of the kernel: Darwin 24 is macOS 15. */
  osRelease: string;
  glibc: string | null;
}

/** True when version `have` is `need` or later. */
function atLeast(have: string, need: string): boolean {
  const [a, b] = [have, need].map((version) => version.split(".").map(Number));
  for (let i = 0; i < b!.length; i++) {
    const [x, y] = [a![i] ?? 0, b![i]!];
    if (x !== y) return x > y;
  }
  return true;
}

/** The release file for this machine and the folder in it, or why there is none. */
export function releaseFor({ platform, arch, osRelease, glibc }: Machine) {
  const release = (name: string, type: string) => ({
    file: `tgk-${TGK_VERSION}-${name}.${type}`,
    folder: `tgk-${TGK_VERSION}-${name}`,
  });
  if (platform === "darwin") {
    if (arch !== "arm64")
      return { problem: `The Ladybird runtime needs a Mac with Apple silicon, not ${arch}.` };
    if (!atLeast(osRelease, "24"))
      return { problem: "The Ladybird runtime needs macOS 15 or later." };
    return release("macos-arm64", "zip");
  }
  if (platform === "linux") {
    if (arch !== "x64")
      return { problem: `The Ladybird runtime for Linux needs an x86-64 machine, not ${arch}.` };
    if (!glibc || !atLeast(glibc, "2.39"))
      return {
        problem: `The Ladybird runtime needs glibc 2.39 or later (Ubuntu 24.04, Debian 13), and this system has ${glibc ? `glibc ${glibc}` : "no glibc"}.`,
      };
    return release("linux-x86_64", "tar.gz");
  }
  return { problem: `There is no Ladybird runtime for ${platform}.` };
}

const CARGO = "1.100";

/** Why the cargo with this `cargo --version` cannot build the host. Null when it can. */
export function cargoProblem(version: string | null): string | null {
  const found = version && /^cargo (\d+\.\d+\.\d+)/.exec(version)?.[1];
  if (!found)
    return `The tgk host needs cargo ${CARGO} or later. Install Rust from https://rustup.rs.`;
  if (atLeast(found, CARGO)) return null;
  return `The tgk host needs cargo ${CARGO} or later, and this is ${found}. Run: rustup update stable`;
}

/** The libraries that `ldd` did not find. */
export function missingLibraries(ldd: string): string[] {
  const names = [...ldd.matchAll(/^\s*(\S+) => not found/gm)].map((match) => match[1]!);
  return [...new Set(names)].sort();
}
