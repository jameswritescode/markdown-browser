import { isNew } from "../shared/comments-state.ts";
import type { CommentAnchor, CommentChange, CommentThread } from "../shared/types.ts";

/** What the store has of the text in the open box. */
export interface DraftState {
  /** Null for a new comment. */
  threadId: string | null;
  anchor: CommentAnchor;
  draftId: string;
  /** The newest text that went to the store. Null when it is empty, or when the save failed. */
  saved: string | null;
  /** The store can have a draft for this box. */
  stored: boolean;
}

/**
 * The change that saves the text of the box as its draft, and the text that the store then has.
 * Null when the store has the text.
 */
export function draftSave(
  state: DraftState,
  typed: string,
): { text: string | null; change: CommentChange } | null {
  const text = typed.trim() ? typed : null;
  if (text === state.saved) return null;
  const { draftId: id, threadId } = state;
  if (text === null) return { text, change: { kind: "drop-draft", id } };
  const anchor = threadId === null ? state.anchor : null;
  return { text, change: { kind: "draft", draft: { id, threadId, anchor, text } } };
}

/** The change for a box that closes without its text. Null when the store has no draft. */
export function draftDrop(state: DraftState): CommentChange | null {
  return state.stored ? { kind: "drop-draft", id: state.draftId } : null;
}

/** The change that sends the text of the box: a new comment, or a message in its thread. */
export function sendChange(state: DraftState, typed: string): CommentChange | null {
  const text = typed.trim();
  if (!text) return null;
  const { threadId, draftId, anchor } = state;
  return threadId === null
    ? { kind: "add", anchor, text, draftId }
    : { kind: "message", id: threadId, author: "user", text, read: null, draftId };
}

/** True when the agent changed a thread after `before`: a thread is new now, or has more messages. */
export function hasUnseen(before: CommentThread[], next: CommentThread[]): boolean {
  const was = new Map(before.map((thread) => [thread.id, thread]));
  return next.some((thread) => {
    const old = was.get(thread.id);
    return isNew(thread) && (!old || !isNew(old) || old.messages.length !== thread.messages.length);
  });
}
