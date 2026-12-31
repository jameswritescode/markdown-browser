import { type Placement, placeAnchor, placeStart } from "../shared/anchor.ts";
import { isShown } from "../shared/comments-state.ts";
import type { CommentAnchor, CommentDoc, CommentDraft, CommentThread } from "../shared/types.ts";
import { stepMatch } from "./find.ts";

const LOST: Placement = { kind: "lost" };

/**
 * The places of the comments in one render of a document. `text` gives the text of the document,
 * or null when there is none.
 */
export function placeCache(text: () => string | null) {
  let places = new Map<string, Placement>();
  return {
    /** The place of an anchor. It changes only after `clear`. */
    of(id: string, anchor: CommentAnchor): Placement {
      let place = places.get(id);
      if (!place) {
        const full = text();
        place = full === null ? LOST : placeAnchor(full, anchor);
        places.set(id, place);
      }
      return place;
    },
    /** The document has a different text. */
    clear() {
      places = new Map();
    },
  };
}

/** The order of the document. The comments with no place come last. */
export function byStart(a: Placement, b: Placement): number {
  const [from, to] = [placeStart(a), placeStart(b)];
  // Infinity - Infinity is not a number.
  return from === to ? 0 : from - to;
}

export type NewDraft = CommentDraft & { anchor: CommentAnchor };

/** The drafts of new comments. A draft of a reply shows in its thread. */
export function newDrafts(doc: CommentDoc | null): NewDraft[] {
  return (doc?.drafts ?? []).filter((draft): draft is NewDraft => draft.anchor !== null);
}

export interface Stop {
  id: string;
  place: Placement;
}

/** The threads that `m` and `M` go to, in the order of the document: the ones that show, and the open one. */
export function stopsOf(
  threads: CommentThread[],
  openId: string | null,
  placeOf: (id: string, anchor: CommentAnchor) => Placement,
): Stop[] {
  return threads
    .filter((thread) => isShown(thread) || thread.id === openId)
    .map((thread) => ({ id: thread.id, place: placeOf(thread.id, thread.anchor) }))
    .sort((a, b) => byStart(a.place, b.place));
}

/**
 * The thread that a step goes to: the one after or before the open thread, and around. With no
 * open thread, the step starts at the top of the view: `inView` tells if a stop is in the view or
 * below it. Null when there are no stops.
 */
export function nextStop(
  stops: Stop[],
  openId: string | null,
  by: 1 | -1,
  inView: (stop: Stop) => boolean,
): string | null {
  let at = stops.findIndex(({ id }) => id === openId);
  if (at === -1) {
    const next = stops.findIndex(inView);
    at = by === 1 ? (next === -1 ? stops.length : next) - 1 : next === -1 ? 0 : next;
  }
  return stops[stepMatch(at, stops.length, by)]?.id ?? null;
}

/**
 * The comment that a click opens, or null. `isHit` tells if the click is on the passage of a
 * comment. With more than one comment there, each click goes to the one after the open comment.
 */
export function nextHit(
  doc: CommentDoc | null,
  isHit: (id: string, anchor: CommentAnchor) => boolean,
  openKey: string | null,
): string | null {
  const hits = [...(doc?.threads ?? []).filter(isShown), ...newDrafts(doc)]
    .filter(({ id, anchor }) => isHit(id, anchor))
    .map(({ id }) => id);
  const at = openKey === null ? -1 : hits.indexOf(openKey);
  return hits[(at + 1) % hits.length] ?? null;
}
