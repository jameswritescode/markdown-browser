import { el } from "./dom.ts";

export interface SidebarItem {
  id: string;
  element: HTMLElement;
}

export interface SidebarSection {
  title: string;
  items: SidebarItem[];
}

export interface SidebarOptions {
  side: "left" | "right";
  className: string;
  /** The name of the sidebar for a screen reader. */
  label: string;
}

/**
 * A sidebar at a side of the document in `host`: sections of items, with a mark on one of them. The
 * style sheet decides if it goes next to the document or over it.
 */
export function mountSidebar(host: HTMLElement, { side, className, label }: SidebarOptions) {
  const element = el("nav", `sidebar ${side} ${className}`);
  element.setAttribute("aria-label", label);
  element.hidden = true;
  host.append(element);
  let items = new Map<string, HTMLElement>();
  let marked: string | null = null;

  const paintMark = () => {
    for (const [id, item] of items) item.classList.toggle("active", id === marked);
  };

  return {
    /** Replaces the items. The first item with an id is the one that `mark` and `item` use. */
    setSections(sections: SidebarSection[], empty = "") {
      items = new Map();
      const parts: HTMLElement[] = [];
      for (const { title, items: own } of sections) {
        if (!own.length) continue;
        const list = el("ul");
        for (const { id, element: item } of own) {
          item.classList.add("sidebar-item");
          const li = el("li");
          li.append(item);
          list.append(li);
          if (!items.has(id)) items.set(id, item);
        }
        parts.push(el("p", "sidebar-title", title), list);
      }
      if (!parts.length && empty) parts.push(el("p", "sidebar-empty", empty));
      element.replaceChildren(...parts);
      paintMark();
    },
    /** Marks an item, and moves it into view when it is not the one that has the mark. */
    mark(id: string | null) {
      if (id === marked) return;
      marked = id;
      paintMark();
      if (id !== null) items.get(id)?.scrollIntoView({ block: "nearest" });
    },
    item: (id: string): HTMLElement | null => items.get(id) ?? null,
    show(on: boolean) {
      element.hidden = !on;
    },
    shown: () => !element.hidden,
    /** True when it shows over the document, because there is no room next to it. */
    isOver: () => !element.hidden && getComputedStyle(element).position === "absolute",
  };
}
