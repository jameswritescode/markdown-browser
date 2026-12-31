import type { MenuItem } from "./context-menu.tsx";

/** A right-click in the page: where it was, the selected text, and the link below the pointer. */
export interface PageMenu {
  x: number;
  y: number;
  selectionText: string;
  linkURL: string;
}

/** The items of the right-click menu. With no items, mdb shows no menu. */
export function menuItems(
  menu: PageMenu,
  platform: NodeJS.Platform = process.platform,
): MenuItem[] {
  const items: MenuItem[] = [];
  if (menu.selectionText)
    items.push(
      {
        id: "copy",
        label: "Copy",
        enabled: true,
        shortcut: platform === "darwin" ? "cmd+c" : "ctrl+shift+c",
      },
      { id: "comment", label: "Comment", enabled: true, shortcut: "c" },
    );
  if (menu.linkURL)
    items.push({ id: "copy-link", label: "Copy link address", enabled: true, shortcut: "" });
  return items;
}
