import { isStdinKey } from "../shared/stdin-key.ts";

/**
 * The front tab after the tab at `closed` went away. `remaining` is the number of tabs that stay.
 * When the front tab closed, the tab to its right takes its place, or the tab to its left when it
 * was the last tab. `moved` tells that a different tab comes to the front.
 */
export function frontAfterClose(
  front: number,
  closed: number,
  remaining: number,
): { front: number; moved: boolean } {
  if (closed === front) return { front: Math.min(closed, remaining - 1), moved: true };
  return { front: closed < front ? front - 1 : front, moved: false };
}

/**
 * The stdin documents that no tab has any more. `closed` has the history of the tabs that went
 * away, and `kept` the history of the tabs that stay. A stdin document lives only in its tabs.
 */
export function goneStdinKeys(closed: readonly string[], kept: Iterable<string>): string[] {
  const stay = new Set(kept);
  return [...new Set(closed.filter((path) => isStdinKey(path) && !stay.has(path)))];
}
