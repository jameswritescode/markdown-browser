import type { CommentThread } from "../shared/types.ts";

// No Node imports here: the page uses these too.

export function waitsForAgent(thread: CommentThread): boolean {
  return !thread.resolved && thread.messages.at(-1)?.author === "user";
}

/** True when the agent changed the thread, and the user did not open it since. */
export function isNew(thread: CommentThread): boolean {
  return !thread.seen;
}
