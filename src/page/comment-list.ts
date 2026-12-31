import { type Placement, placeStart } from "../shared/anchor.ts";
import { isNew } from "../shared/comments-state.ts";
import type { CommentDoc } from "../shared/types.ts";
import { el } from "./dom.ts";
import { mountSidebar, type SidebarItem } from "./sidebar.ts";

const PLACE_NOTES: Record<Placement["kind"], string[]> = {
  found: [],
  changed: ["passage changed"],
  lost: ["not in the document"],
};

/**
 * The sidebar with all the comments of a document. `select` gets the id of a thread, or of the
 * draft of a new comment.
 */
export function mountCommentList(host: HTMLElement, select: (id: string) => void) {
  const sidebar = mountSidebar(host, {
    side: "right",
    className: "comment-list",
    label: "Comments",
  });

  const itemOf = (id: string, text: string, quote: string, notes: string[]): SidebarItem => {
    const element = el("div", "comment-row");
    element.append(
      el("div", "comment-row-quote", quote.replace(/\s+/g, " ")),
      el("div", "comment-row-text", text),
    );
    for (const note of notes)
      element.append(el("div", `comment-row-note${note === "new" ? " new" : ""}`, note));
    element.addEventListener("click", (event) => {
      if (!(event.target as Element).closest(".comment-box")) select(id);
    });
    return { id, element };
  };

  return {
    ...sidebar,
    /** Shows these comments. `placeOf` gives the place of a thread or of a new comment. */
    update(doc: CommentDoc, placeOf: (id: string) => Placement) {
      const threads = doc.threads
        .map((thread) => ({ thread, place: placeOf(thread.id) }))
        .sort((a, b) => byStart(a.place, b.place))
        .map(({ thread, place }) => ({
          resolved: thread.resolved,
          item: itemOf(thread.id, thread.messages.at(-1)?.text ?? "", thread.anchor.quote, [
            ...(isNew(thread) ? ["new"] : []),
            ...PLACE_NOTES[place.kind],
          ]),
        }));
      const drafts = doc.drafts.map((draft) => {
        const thread = doc.threads.find(({ id }) => id === draft.threadId);
        return itemOf(
          draft.threadId ?? draft.id,
          draft.text,
          (draft.anchor ?? thread?.anchor)?.quote ?? "",
          thread ? ["reply"] : PLACE_NOTES[placeOf(draft.id).kind],
        );
      });
      const withState = (resolved: boolean) =>
        threads.filter((thread) => thread.resolved === resolved).map(({ item }) => item);
      // The draft of a reply has the id of its thread, and the thread comes first or is resolved.
      sidebar.setSections(
        [
          { title: "Open", items: withState(false) },
          { title: "Drafts", items: drafts },
          { title: "Resolved", items: withState(true) },
        ],
        "No comments. Select text and press c.",
      );
    },
  };
}

/** The order of the document. The comments with no place come last. */
export function byStart(a: Placement, b: Placement): number {
  const [from, to] = [placeStart(a), placeStart(b)];
  // Infinity - Infinity is not a number.
  return from === to ? 0 : from - to;
}
