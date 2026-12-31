import type { CommentDoc, CommentThread } from "./types.ts";

/** What the page and the main process say about a comment on a document from stdin. */
export const NO_STDIN_COMMENTS = "no comments on piped documents";

/** Who has the next word in a thread. `mdb comments` shows these words. */
export type ThreadState = "waits for the agent" | "waits for the user" | "resolved";

export function threadState(thread: CommentThread): ThreadState {
  if (thread.resolved) return "resolved";
  return thread.messages.at(-1)?.author === "user" ? "waits for the agent" : "waits for the user";
}

export function waitsForAgent(thread: CommentThread): boolean {
  return threadState(thread) === "waits for the agent";
}

/** True when the agent changed the thread, and the user did not open it since. */
export function isNew(thread: CommentThread): boolean {
  return !thread.seen;
}

/** True for a thread that shows in the document: it is not resolved, or it is new. */
export function isShown(thread: CommentThread): boolean {
  return threadState(thread) !== "resolved" || isNew(thread);
}

export interface CommentCounts {
  /** The threads that are not resolved: `forAgent` and `forUser` together. */
  open: number;
  forAgent: number;
  forUser: number;
  resolved: number;
  /** The threads that are new. */
  fresh: number;
  drafts: number;
}

export function countComments(doc: Pick<CommentDoc, "threads" | "drafts"> | null): CommentCounts {
  const threads = doc?.threads ?? [];
  const count = (state: ThreadState) =>
    threads.filter((thread) => threadState(thread) === state).length;
  const forAgent = count("waits for the agent");
  const forUser = count("waits for the user");
  return {
    open: forAgent + forUser,
    forAgent,
    forUser,
    resolved: count("resolved"),
    fresh: threads.filter(isNew).length,
    drafts: doc?.drafts.length ?? 0,
  };
}
