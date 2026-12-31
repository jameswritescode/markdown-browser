import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  createRoot,
  makeTheme,
  type Root,
  useTerminalColors,
  WebView,
  type WebViewHandle,
} from "@zenbu-labs/pixel";
import { screen, type WebContents } from "@zenbu-labs/pixel/electron";
import { useEffect, useState } from "react";
import { hasDisplay } from "../core/display.ts";
import { terminalTitle } from "../core/terminal-title.ts";
import type { StartOptions } from "../shared/types.ts";
import { ContextMenu, type MenuItem } from "./context-menu.tsx";
import { devtoolsOn } from "./devtools.ts";
import { attachIpc } from "./ipc.ts";
import { lockNavigation, resetZoomOnLoad } from "./navigation.ts";
import { oncePerValue } from "./once-per-value.ts";
import { openUrl } from "./open-url.ts";
import { cellDisplayScale, displayZoom, paneAction } from "./pane-keys.ts";

const PAGE_URL = pathToFileURL(join(__dirname, "..", "page", "index.html")).href;
const PRELOAD = join(__dirname, "preload.js");
const COPY_SHORTCUT = process.platform === "darwin" ? "cmd+c" : "ctrl+shift+c";

interface PageMenu {
  x: number;
  y: number;
  selectionText: string;
  linkURL: string;
}

function menuItems(menu: PageMenu): MenuItem[] {
  const items: MenuItem[] = [];
  if (menu.selectionText)
    items.push(
      { id: "copy", label: "Copy", enabled: true, shortcut: COPY_SHORTCUT },
      { id: "comment", label: "Comment", enabled: true, shortcut: "c" },
    );
  if (menu.linkURL)
    items.push({ id: "copy-link", label: "Copy link address", enabled: true, shortcut: "" });
  return items;
}

export interface PaneOptions {
  /** The terminal device of the pane. pixel uses its own terminal when this is missing. */
  tty?: string;
  cwd?: string;
  /** The environment of the pane, where pixel finds the terminal and the render options. */
  env?: Record<string, string>;
  /** The most frames each second for this pane. */
  fps?: number | null;
  /** The page can take a document from outside. */
  ready?(pane: Pane): void;
  /**
   * The pane stopped. Without this, a stopped pane quits the app, as pixel does for its only root.
   * `quit` is true when the user ended mdb, and not when the terminal went away.
   */
  exit?(code: number, quit: boolean): void;
}

/** One mdb page in one terminal pane: a pixel root, its page, and the IPC state of the page. */
export interface Pane {
  root: Root;
  /** The page, or null before the page starts. */
  contents(): WebContents | null;
  stop(): void;
}

export function openPane(options: StartOptions, config: PaneOptions = {}): Pane {
  let view: WebViewHandle | null = null;
  let closeMenu: (() => void) | null = null;
  let detachIpc: (() => void) | null = null;
  let zoom = 1;
  let quit = false;
  // On a server, Electron sees one display that is not real, with a scale of 1. The display of the
  // user is on a different computer, and only the size of the terminal cells tells its scale.
  const seesDisplay = hasDisplay(process.env, process.platform);
  // Without the prop, pixel turns the DevTools on when NODE_ENV is not "production".
  const devtools = devtoolsOn(config.env, process.env);

  // pixel takes the scale of the display that has the mouse pointer when the pane starts. The pane
  // can be on a different display, and then the page is too large or too small. The user presses
  // the key with the pointer on the display of the pane, and the zoom makes up the difference.
  function resetZoom(): void {
    const scale = seesDisplay
      ? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).scaleFactor
      : cellDisplayScale(root.info.cellHeight);
    const fixed = Number(config.env?.PIXEL_DISPLAY_SCALE) > 0;
    zoom = fixed ? 1 : displayZoom(root.displayScale, scale);
    view?.webContents.setZoomFactor(zoom);
  }

  function quitByUser(): void {
    quit = true;
    pane.stop();
  }

  async function copySelection(): Promise<void> {
    const text = (await view?.webContents.executeJavaScript("getSelection().toString()")) as
      | string
      | undefined;
    if (text) root.setClipboard(text);
  }

  const root = createRoot({
    name: "mdb",
    ...(config.tty && { tty: config.tty }),
    ...(config.cwd && { cwd: config.cwd }),
    ...(config.env && { sessionEnv: config.env }),
    // pixel zooms the page when the terminal's cell size changes, as for a font zoom. A Rex pane
    // that gets its real size after mdb starts looks like one, and the page becomes about 2.3 times
    // too large. mdb keeps the page at its own zoom, as it does when the page loads.
    onResize: () => view?.webContents.setZoomFactor(zoom),
    onKey(event) {
      if (event.kind !== "press") return false;
      if (closeMenu) {
        closeMenu();
        if (event.key === "escape") return true;
      }
      const action = paneAction(event);
      if (action === "quit") quitByUser();
      if (action === "copy") void copySelection();
      if (action === "reset-zoom") resetZoom();
      return action !== null;
    },
    ...(config.exit && {
      onExit: (code: number) => {
        detachIpc?.();
        config.exit?.(code, quit);
      },
    }),
  });

  const pane: Pane = {
    root,
    contents: () => view?.webContents ?? null,
    stop: () => {
      // The terminal keeps the last title. An empty one gives the title back to the terminal.
      root.setTitle("");
      root.stop();
    },
  };

  if (options.background === "transparent") root.setClearColor([0, 0, 0, 0]);
  if (config.fps) root.setRender({ maxFps: config.fps });
  if (!seesDisplay) resetZoom();

  // Each render gives the ref again. A new session there would lose the stdin documents and the
  // watchers of the page.
  const setUpPage = oncePerValue((contents: WebContents) => {
    lockNavigation(contents, PAGE_URL);
    resetZoomOnLoad(contents, () => zoom);
    contents.on("page-title-updated", (_event, title) => root.setTitle(terminalTitle(title)));
    detachIpc?.();
    detachIpc = attachIpc(options, contents, {
      copy: (text) => root.setClipboard(text),
      openExternal: (url) => openUrl(url, config.env),
      quit: quitByUser,
      ready: () => config.ready?.(pane),
    });
  });

  function App() {
    const [menu, setMenu] = useState<PageMenu | null>(null);
    const theme = makeTheme(useTerminalColors());
    const items = menu ? menuItems(menu) : [];
    const menuOpen = items.length > 0;
    useEffect(() => {
      closeMenu = menuOpen ? () => setMenu(null) : null;
    }, [menuOpen]);
    return (
      <>
        <WebView
          ref={(handle: WebViewHandle | null) => {
            view = handle;
            setUpPage(handle?.webContents ?? null);
          }}
          src={PAGE_URL}
          preload={PRELOAD}
          autoFocus
          devtools={devtools}
          onOpenWindow="deny"
          browserWindowOptions={{ transparent: true, backgroundColor: "#00000000" }}
          style={{ width: "100%", height: "100%" }}
          onContextMenu={(params) =>
            setMenu({
              x: params.x * root.displayScale,
              y: params.y * root.displayScale,
              selectionText: params.selectionText.trim(),
              linkURL: params.linkURL,
            })
          }
        />
        {menu && menuOpen && (
          <ContextMenu
            x={menu.x}
            y={menu.y}
            bounds={{ width: root.info.width, height: root.info.height }}
            items={items}
            rem={root.info.basePx}
            theme={theme}
            onAction={(id) => {
              if (id === "copy") root.setClipboard(menu.selectionText);
              if (id === "comment") view?.webContents.send("mdb:comment-request");
              if (id === "copy-link") root.setClipboard(menu.linkURL);
              setMenu(null);
            }}
            onClose={() => setMenu(null)}
          />
        )}
      </>
    );
  }

  root.render(<App />);
  return pane;
}
