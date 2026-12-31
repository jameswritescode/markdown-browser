import type { CommentAnchor } from "../shared/types.ts";

/** How much text an anchor keeps on each side of its quote. */
const CONTEXT = 60;
// The numbers below count characters that are not white space.
/** How much of a side must be the same as in the anchor. */
const NEAR = 20;
/** With only one match, a longer quote needs less of a side: this much together, but SHORT_SIDE at least. */
const QUOTE_AND_SIDE = 30;
/** A side that is shorter than NEAR, because the document starts or ends there, proves little. */
const SHORT_SIDE = 10;
/** A quote or a side this long needs nothing next to it, if the document has it only once. */
const LONG = 40;
/** The most text that can replace a passage, between the text before it and the text after it. */
const MAX_GAP = 2_000;

export type Placement =
  | { kind: "found"; start: number; end: number }
  /** The passage has new text, or is gone. `at` is a character in the place where it was. */
  | { kind: "changed"; at: number }
  | { kind: "lost" };

const LOST: Placement = { kind: "lost" };

/** Where a place starts in the text. A lost place is after all the text. */
export function placeStart(place: Placement): number {
  if (place.kind === "found") return place.start;
  return place.kind === "changed" ? place.at : Infinity;
}

export function makeAnchor(
  text: string,
  start: number,
  end: number,
  heading: string | null,
): CommentAnchor {
  const quote = text.slice(start, end);
  const from = start + (quote.length - quote.trimStart().length);
  const to = from + quote.trim().length;
  // A slice that is much too long, because white space can be most of it.
  const before = text.slice(Math.max(0, from - CONTEXT * 20), from).replace(/\s+/g, " ");
  const after = text.slice(to, to + CONTEXT * 20).replace(/\s+/g, " ");
  return {
    matches: [...matches(squeezed(text).text, squeeze(quote))].length,
    quote: quote.trim(),
    before: before.slice(-CONTEXT),
    after: after.slice(0, CONTEXT),
    heading,
  };
}

/** A text without its white space, and the place of each character in the full text. */
interface Squeezed {
  full: string;
  text: string;
  at: number[];
}

const squeeze = (text: string) => text.replace(/\s+/g, "");

// A document can have many comments, and each one looks in the same text.
let last: Squeezed | null = null;

function squeezed(full: string): Squeezed {
  if (last?.full === full) return last;
  const at: number[] = [];
  for (const run of full.matchAll(/\S+/g))
    for (let i = 0; i < run[0].length; i++) at.push(run.index + i);
  return (last = { full, text: squeeze(full), at });
}

function* matches(text: string, part: string): Generator<number> {
  for (let at = text.indexOf(part); at !== -1; at = text.indexOf(part, at + 1)) yield at;
}

/** The place of the only match of `part`, or null. */
function onlyMatch(text: string, part: string): number | null {
  const [first, second] = matches(text, part);
  return first === undefined || second !== undefined ? null : first;
}

/**
 * Finds the passage of an anchor in the text of a document. White space does not count: the page
 * and the command line get different white space from the same document. When two places are
 * equally good, the passage has no place: a comment must never show on the wrong text.
 */
export function placeAnchor(full: string, anchor: CommentAnchor): Placement {
  const { text, at } = squeezed(full);
  const quote = squeeze(anchor.quote);
  const before = squeeze(anchor.before);
  const after = squeeze(anchor.after);
  if (!quote || !text) return LOST;

  const found = placeQuote(text, quote, before, after, anchor.matches);
  if (found !== null)
    return { kind: "found", start: at[found]!, end: at[found + quote.length - 1]! + 1 };
  const place = placeGap(text, before, after);
  return place === null ? LOST : { kind: "changed", at: at[place]! };
}

function placeQuote(
  text: string,
  quote: string,
  before: string,
  after: string,
  matchesBefore: number,
): number | null {
  const starts = [...matches(text, quote)];
  const near =
    starts.length === 1
      ? Math.min(NEAR, Math.max(SHORT_SIDE, QUOTE_AND_SIDE - quote.length))
      : NEAR;
  const head = before.slice(-near);
  const tail = after.slice(0, near);
  const enough = (side: string, atEdge: boolean) => side.length >= SHORT_SIDE || atEdge;
  const sidesAt = (start: number) => {
    const end = start + quote.length;
    const headAgrees =
      text.slice(Math.max(0, start - near), start).endsWith(head) &&
      enough(head, start === head.length);
    const tailAgrees =
      text.startsWith(tail, end) && enough(tail, end + tail.length === text.length);
    return Number(headAgrees) + Number(tailAgrees);
  };
  // When the document has the quote fewer times than before, the passage can be the one that went
  // away. The same words next to that place then have one side that agrees.
  const oneIsGone = starts.length < matchesBefore;
  for (const sides of oneIsGone ? [2] : [2, 1]) {
    const best = starts.filter((start) => sidesAt(start) === sides);
    if (best.length) return best.length === 1 ? best[0]! : null;
  }
  return !oneIsGone && starts.length === 1 && quote.length >= LONG ? starts[0]! : null;
}

/** A character in the place between `before` and `after`, or null when the place is not sure. */
function placeGap(text: string, before: string, after: string): number | null {
  const sides = [
    [before, after],
    [before.slice(-NEAR), after.slice(0, NEAR)],
  ] as const;
  for (const [head, tail] of sides) {
    const gaps: { start: number; end: number }[] = [];
    // An empty side is the start or the end of the document.
    for (const at of head ? matches(text, head) : [0]) {
      const start = at + head.length;
      const end = tail ? text.indexOf(tail, start) : text.length;
      if (end !== -1 && end - start <= MAX_GAP) gaps.push({ start, end });
    }
    if (gaps.length === 1) return inGap(text, gaps[0]!.start, gaps[0]!.end);
  }
  if (before.length >= LONG) {
    const at = onlyMatch(text, before);
    if (at !== null) return Math.min(at + before.length, text.length - 1);
  }
  if (after.length >= LONG) {
    const at = onlyMatch(text, after);
    if (at !== null) return Math.max(at - 1, 0);
  }
  return null;
}

/** The first character of the new text, or the last one before the place when nothing is there. */
function inGap(text: string, start: number, end: number): number {
  return end > start ? start : Math.min(Math.max(start - 1, 0), text.length - 1);
}
