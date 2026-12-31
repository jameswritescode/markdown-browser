import { expect, test } from "vitest";
import { cargoProblem, missingLibraries, releaseFor } from "../spike/tools/platform.mts";

const mac = { platform: "darwin", arch: "arm64", osRelease: "25.1.0", glibc: null };
const linux = { platform: "linux", arch: "x64", osRelease: "6.8.0-49-generic", glibc: "2.39" };

test("each platform with a Ladybird runtime gets its release file", () => {
  expect(releaseFor(mac)).toEqual({
    file: "tgk-0.2.0-macos-arm64.zip",
    folder: "tgk-0.2.0-macos-arm64",
  });
  expect(releaseFor(linux)).toEqual({
    file: "tgk-0.2.0-linux-x86_64.tar.gz",
    folder: "tgk-0.2.0-linux-x86_64",
  });
  expect(releaseFor({ ...linux, glibc: "2.41" })).toHaveProperty("file");
  expect(releaseFor({ ...linux, glibc: "3.0" })).toHaveProperty("file");
});

test("a platform with no runtime gets one line that says what is missing", () => {
  const problem = (machine: Parameters<typeof releaseFor>[0]) => {
    const found = releaseFor(machine);
    return "problem" in found ? found.problem : null;
  };
  expect(problem({ ...mac, arch: "x64" })).toMatch(/Apple silicon/);
  expect(problem({ ...mac, osRelease: "23.6.0" })).toMatch(/macOS 15/);
  expect(problem({ ...linux, arch: "arm64" })).toMatch(/x86-64/);
  expect(problem({ ...linux, glibc: "2.36" })).toMatch(/glibc 2\.39 or later.*2\.36/);
  expect(problem({ ...linux, glibc: null })).toMatch(/glibc/);
  expect(problem({ ...linux, platform: "win32" })).toMatch(/win32/);
});

test("cargo must be new enough for tgk", () => {
  expect(cargoProblem("cargo 1.100.1 (3acc79c0c 2026-11-05)")).toBeNull();
  expect(cargoProblem("cargo 1.101.0")).toBeNull();
  expect(cargoProblem("cargo 2.0.0")).toBeNull();
  expect(cargoProblem("cargo 1.75.0")).toMatch(/1\.100.*1\.75\.0/);
  expect(cargoProblem(null)).toMatch(/cargo.*rustup/);
});

test("the libraries that the system does not have come from the output of ldd", () => {
  const ldd = `
	linux-vdso.so.1 (0x00007ffd)
	libvulkan.so.1 => not found
	liblagom-ak.so.0 => /r/lib/liblagom-ak.so.0 (0x00007f)
	libpulse.so.0 => not found
	libvulkan.so.1 => not found`;
  expect(missingLibraries(ldd)).toEqual(["libpulse.so.0", "libvulkan.so.1"]);
  expect(missingLibraries("\tstatically linked")).toEqual([]);
});
