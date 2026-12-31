import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { USAGE } from "../src/cli/usage.ts";

const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");

/** The `--options` that a text names. */
const named = (text: string) =>
  new Set(text.match(/(?<![\w-])--[a-z][a-z-]*(?:\.[a-z][a-z-]*)*/g) ?? []);

// The options that mdb takes: each string in the code of the parsers that starts with an option.
const PARSERS = ["src/core/args.ts", "src/cli/launch.ts", "src/cli/comments.ts"];
const OPTIONS = [
  ...new Set(
    PARSERS.flatMap((path) =>
      [...read(path).matchAll(/["'`](--[a-z][a-z-]*)/g)].map((match) => match[1]!),
    ),
  ),
].sort();

const PLACES: Record<string, string> = {
  "the usage text": USAGE,
  "skill/SKILL.md": read("skill/SKILL.md"),
  "docs/usage.md": read("docs/usage.md"),
};
const EVERYWHERE = Object.keys(PLACES);

/** The places that leave an option out on purpose. */
const LEFT_OUT: Record<string, string[]> = {
  // mdb gives these to the mdb that it starts in a new pane. Nobody types them.
  "--tab": EVERYWHERE,
  "--wait-token": EVERYWHERE,
  // Only the terminal runs `mdb --resume <id>`. The guide tells how to trust that command.
  "--resume": ["the usage text", "skill/SKILL.md"],
  // The usage text is what --help shows.
  "--help": ["the usage text"],
  // An agent does not choose the background, and does not need the version.
  "--solid": ["skill/SKILL.md"],
  "--version": ["skill/SKILL.md"],
};

/** Options of other commands in the examples. */
const OTHER_COMMANDS = ["--json", "--config.side-effects-cache"];

test("the code of the parsers gives the options of mdb", () => {
  expect(OPTIONS).toEqual(expect.arrayContaining(["--split", "--all", "--reply", "--help"]));
  expect(Object.keys(LEFT_OUT).filter((option) => !OPTIONS.includes(option))).toEqual([]);
});

test.each(EVERYWHERE)("%s names each option of mdb, but not one that it leaves out", (place) => {
  const found = named(PLACES[place]!);
  expect(OPTIONS.filter((option) => found.has(option))).toEqual(
    OPTIONS.filter((option) => !LEFT_OUT[option]?.includes(place)),
  );
});

test.each(EVERYWHERE)("%s names no option that mdb does not take", (place) => {
  const unknown = [...named(PLACES[place]!)].filter(
    (option) => !OPTIONS.includes(option) && !OTHER_COMMANDS.includes(option),
  );
  expect(unknown).toEqual([]);
});
