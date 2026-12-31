/** Where a point of the text is: from the top of the view, and the scroll at that time. */
export interface Place {
  offset: number;
  scroll: number;
}

/**
 * The first of `count` items, from top to bottom, whose bottom is below `top`. -1 when no item is.
 */
export function firstBelow(count: number, bottomOf: (index: number) => number, top: number) {
  let from = 0;
  let to = count;
  while (from < to) {
    const middle = (from + to) >> 1;
    if (bottomOf(middle) > top) to = middle;
    else from = middle + 1;
  }
  return from < count ? from : -1;
}

/** The scroll that puts the text of `saved` in its place again, after the layout changed. */
export function placeAfter(saved: Place, now: Place & { max: number }): number {
  if (saved.scroll <= 0) return now.scroll;
  // A document that gets shorter moves the scroll to its new end. Each other difference is a
  // scroll of the user or the page.
  const cut = now.scroll < saved.scroll && now.scroll >= now.max;
  const scrolled = cut ? 0 : now.scroll - saved.scroll;
  return now.scroll + now.offset - (saved.offset - scrolled);
}

/**
 * The block of `now` that shows what the block `at` of `before` showed. A live reload replaces
 * all blocks, so only their text tells which is which. -1 when `now` has no blocks.
 */
export function blockAfter(before: string[], at: number, now: string[]): number {
  const shorter = Math.min(before.length, now.length);
  let head = 0;
  while (head < shorter && before[head] === now[head]) head++;
  if (at < head) return at;
  let tail = 0;
  while (tail < shorter - head && before.at(-1 - tail) === now.at(-1 - tail)) tail++;
  const moved = now.length - before.length;
  if (at >= before.length - tail) return at + moved;
  // The block is in the part that changed. The same text can be there, at a different place.
  let found = -1;
  for (let i = head; i < now.length - tail; i++)
    if (now[i] === before[at] && (found < 0 || Math.abs(i - at) < Math.abs(found - at))) found = i;
  if (found >= 0) return found;
  // The block itself changed. Count from the nearer end of the part that changed.
  const fromHead = at - head;
  const fromTail = before.length - tail - at;
  const guess = fromHead < fromTail ? at : at + moved;
  return Math.min(Math.max(guess, head), Math.max(now.length - tail - 1, head), now.length - 1);
}
