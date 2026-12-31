import type { Placement } from "../../src/shared/anchor.ts";

/** An edit to a document with a comment, for the CLI and the page: both must place it the same. */
export interface AnchorCase {
  name: string;
  before: string;
  /** The rendered text of the passage. White space does not count. */
  quote: string;
  /** Which match of the quote has the comment, from 0. */
  nth: number;
  after: string;
  /** "not found" is changed or lost: only a place on the wrong words is an error. */
  expect: Placement["kind"] | "not found";
  /** The lines of the passage in `after`, or near it. */
  lines: [number, number] | null;
}

const ROLLOUT = `# Plan

Some words about the plan, so that the text has neighbours.

## Rollout

We will migrate all users at once during the night, and then we watch the graphs.

## After

The team writes a report about the rollout and sends it to everyone.
`;

const LONG_QUOTE = "The cache is invalidated on each write to the primary database";

export const ANCHOR_CASES: AnchorCase[] = [
  {
    name: "an edit in a different place",
    before: ROLLOUT,
    quote: "migrate all users at once",
    nth: 0,
    after: ROLLOUT.replace("# Plan\n", "# Plan\n\nA new first paragraph.\n\nAnd one more.\n"),
    expect: "found",
    lines: [11, 11],
  },
  {
    name: "the commented one of two equal passages goes away",
    before: "# Plan\n\n## Owners of the work\n\nTBD\n\n## Budget for the work\n\nTBD\n\n## End\n\nBye.\n",
    quote: "TBD",
    nth: 0,
    after: "# Plan\n\n## Owners of the work\n\n## Budget for the work\n\nTBD\n\n## End\n\nBye.\n",
    expect: "changed",
    lines: [3, 3],
  },
  {
    name: "one of two equal passages in a list goes away",
    before: "Owner of the first part: TBD\n\nOwner of the second part: TBD\n",
    quote: "TBD",
    nth: 0,
    after: "Owner of the first part: Ann\n\nOwner of the second part: TBD\n",
    expect: "changed",
    lines: [1, 1],
  },
  {
    name: "a passage with new words between the same sentences",
    before: ROLLOUT,
    quote: "migrate all users at once",
    nth: 0,
    after: ROLLOUT.replace("migrate all users at once", "move the users in three stages"),
    expect: "changed",
    lines: [7, 7],
  },
  {
    name: "a full paragraph with new words",
    before: ROLLOUT,
    quote: "We will migrate all users at once during the night, and then we watch the graphs.",
    nth: 0,
    after: ROLLOUT.replace(/We will migrate.*/, "Now in stages.\nEach one takes a week."),
    expect: "changed",
    lines: [7, 8],
  },
  {
    name: "the full section goes away",
    before: ROLLOUT,
    quote: "all users at once",
    nth: 0,
    after: "# Plan\n\nThis document has a new subject now.\n",
    expect: "lost",
    lines: null,
  },
  {
    name: "a passage across two list items",
    before: "Steps of the plan:\n\n- Stop the writes\n- Copy the data\n- Start again\n",
    quote: "the writes Copy the",
    nth: 0,
    after: "# New title\n\nSteps of the plan:\n\n- Stop the writes\n- Copy the data\n- Start again\n",
    expect: "found",
    lines: [5, 6],
  },
  {
    name: "a passage in a table cell",
    before: "Costs per month:\n\n| Part | Cost |\n| --- | --- |\n| Disk | 10 euro |\n| Network | 25 euro |\n",
    quote: "25 euro",
    nth: 0,
    after:
      "# Costs\n\nCosts per month:\n\n| Part | Cost |\n| --- | --- |\n| Disk | 10 euro |\n| Network | 25 euro |\n",
    expect: "found",
    lines: [8, 8],
  },
  {
    name: "a passage in a footnote",
    before: "A claim.[^1]\n\n[^1]: The source of this claim is a book.\n\nThe last words.\n",
    quote: "source of this claim",
    nth: 0,
    after: "Hello.\n\nA claim.[^1]\n\n[^1]: The source of this claim is a book.\n\nThe last words.\n",
    expect: "found",
    lines: [5, 5],
  },
  {
    name: "a passage in an inline footnote",
    before: "A claim.^[The source of this claim is a book.]\n\nThe last words.\n",
    quote: "source of this claim",
    nth: 0,
    after: "Hello.\n\nA claim.^[The source of this claim is a book.]\n\nThe last words.\n",
    expect: "found",
    lines: [3, 3],
  },
  {
    name: "a passage in a code block, with characters that HTML escapes",
    before: 'Run it:\n\n```js\nif (a < b && c) say("x");\nstop();\n```\n',
    quote: 'a < b && c) say("x")',
    nth: 0,
    after: 'Now\n\nRun it:\n\n```js\nif (a < b && c) say("x");\nstop();\n```\n',
    expect: "found",
    lines: [5, 8],
  },
  {
    name: "a passage in a document with raw HTML and a diagram",
    before:
      "<details>\n<summary>More about it</summary>\n\nThe hidden words are here.\n\n</details>\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\nThe words after the diagram.\n",
    quote: "words after the diagram",
    nth: 0,
    after:
      "# Top\n\n<details>\n<summary>More about it</summary>\n\nThe hidden words are here.\n\n</details>\n\n```mermaid\nflowchart LR\n  A --> C\n```\n\nThe words after the diagram.\n",
    expect: "found",
    lines: [15, 15],
  },
  {
    name: "frontmatter and CRLF line ends",
    before: "---\r\ntitle: Plan\r\n---\r\n\r\nThe first words.\r\n\r\nThe commented words.\r\n",
    quote: "commented words",
    nth: 0,
    after:
      "---\r\ntitle: Plan\r\nowner: Ann\r\n---\r\n\r\nThe first words.\r\n\r\nThe commented words.\r\n",
    expect: "found",
    lines: [8, 8],
  },
  {
    name: "a long passage with new words on both sides",
    before: `It is simple. ${LONG_QUOTE}. That is slow.\n`,
    quote: LONG_QUOTE,
    nth: 0,
    after: `Read this with care, please: ${LONG_QUOTE}, and we measured that.\n`,
    expect: "found",
    lines: [1, 1],
  },
  {
    name: "a passage with some words that are the same next to it",
    before: ROLLOUT,
    quote: "migrate all users at once",
    nth: 0,
    after: "# New\n\nThen we will migrate all users at once during the night of Monday.\n",
    expect: "found",
    lines: [3, 3],
  },
  {
    name: "a very short passage needs more words that are the same",
    before: "The costs for the first year:\n\n- Owner: TBD\n\nBye now to all.\n",
    quote: "TBD",
    nth: 0,
    after: "The names of the last team:\n\n- Owner: TBD\n\nThis is the end.\n",
    expect: "lost",
    lines: null,
  },
  {
    name: "a short passage with new words on both sides",
    before: "It is simple. The cache is cold. That is slow.\n",
    quote: "cache is cold",
    nth: 0,
    after: "Nobody knows if a cache is cold, or if the disk is full.\n",
    expect: "lost",
    lines: null,
  },
  {
    name: "two equal paragraphs with equal neighbours",
    before: "Same neighbour here.\n\nCheck this again.\n\nSame neighbour here.\n",
    quote: "Check this again.",
    nth: 0,
    after:
      "Same neighbour here.\n\nCheck this again.\n\nSame neighbour here.\n\nCheck this again.\n\nSame neighbour here.\n",
    expect: "lost",
    lines: null,
  },
  ...(["start", "middle", "end"] as const).flatMap((where, i): AnchorCase[] =>
    (
      [
        ["list item", (name: string) => `- ${name}: TBD\n`],
        ["paragraph", (name: string) => `The ${name} is TBD for now.\n\n`],
        ["table row", (name: string) => `| ${name} | TBD |\n`],
        ["long passage", (name: string) => `- ${name}: ${LONG_QUOTE}\n`],
      ] as const
    ).map(([shape, block]) => {
      const head = shape === "table row" ? "| Item | Status |\n| --- | --- |\n" : "";
      const names = ["Owner", "Date", "Budget"];
      return {
        name: `the commented ${shape} goes away at the ${where}, and the others have the same words`,
        before: head + names.map(block).join(""),
        quote: shape === "long passage" ? LONG_QUOTE : "TBD",
        nth: i,
        after:
          head +
          names
            .filter((_, at) => at !== i)
            .map(block)
            .join(""),
        expect: "not found",
        lines: null,
      };
    }),
  ),
];

/** Where the passage is in `text`, without regard to white space. */
export function passageIn(text: string, quote: string, nth = 0): [number, number] {
  const parts = quote.replace(/\s/g, "").split("");
  const pattern = parts.map((ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*");
  const match = [...text.matchAll(new RegExp(pattern, "g"))][nth];
  if (!match) throw new Error(`no match ${nth} of "${quote}"`);
  return [match.index, match.index + match[0].length];
}
