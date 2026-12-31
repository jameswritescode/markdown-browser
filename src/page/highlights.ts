/**
 * The highlights of one tab. `CSS.highlights` is one registry for the whole page, and the
 * documents of all the tabs are in the page. Thus only this module uses the registry.
 */
export interface Highlights {
  /**
   * Sets the ranges of a highlight of the tab. They show only while the tab is in front. A
   * highlight with a higher priority shows on top.
   */
  paint(name: string, ranges: Range[], priority?: number): void;
}

/** What the tab does with its highlights when it comes to the front, and when it leaves. */
export interface TabHighlights extends Highlights {
  /** The tab came to the front: the page shows its highlights, and no others. */
  show(): void;
  /** The tab left the front, or closed. */
  hide(): void;
}

/** The highlights that the registry has now: those of the front tab. */
let shown: Map<string, Highlight> | null = null;

export function tabHighlights(): TabHighlights {
  const own = new Map<string, Highlight>();
  return {
    paint(name, ranges, priority = 0) {
      const made = ranges.length ? new Highlight(...ranges) : null;
      if (made) {
        made.priority = priority;
        own.set(name, made);
      } else own.delete(name);
      if (shown !== own) return;
      if (made) CSS.highlights.set(name, made);
      else CSS.highlights.delete(name);
    },
    show() {
      shown = own;
      CSS.highlights.clear();
      for (const [name, made] of own) CSS.highlights.set(name, made);
    },
    hide() {
      if (shown !== own) return;
      shown = null;
      CSS.highlights.clear();
    },
  };
}
