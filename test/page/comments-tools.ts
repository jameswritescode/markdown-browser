import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { commentsCommand } from "../../src/cli/comments.ts";
import { changeComments, readComments } from "../../src/core/comments.ts";
import type { CommentChange, CommentDoc } from "../../src/shared/types.ts";
import type { Page } from "./page.ts";

/** A store of comments that the page and the test both use. */
export function makeStore() {
  const state = mkdtempSync(join(tmpdir(), "mdb-state-"));
  const env = { XDG_STATE_HOME: state };
  return {
    state,
    env,
    read(path: string): CommentDoc {
      const doc = readComments(resolve(path), env);
      if ("problem" in doc) throw new Error(doc.problem);
      return doc;
    },
    /** Makes a change, and gives the id of the thread. */
    async change(path: string, change: CommentChange): Promise<string> {
      const result = await changeComments(resolve(path), change, env);
      if (!result.ok) throw new Error(result.problem);
      return result.id ?? "";
    },
    /** Runs `mdb comments`, as an agent does. */
    async agent(...argv: string[]): Promise<void> {
      const io = { cwd: resolve("."), env, stdin: Readable.from([]) };
      const { code, err } = await commentsCommand(argv, io);
      if (code !== 0) throw new Error(err);
    },
    remove: () => rmSync(state, { recursive: true, force: true }),
  };
}

export type Store = ReturnType<typeof makeStore>;

const FRONT = ".tab-pane:not(.background) .markdown-body";

/** Selects from the start of `from` to the end of `to` in the document of the front tab. */
export async function select(page: Page, from: string, to = from): Promise<void> {
  const found = await page.eval<boolean>(`(() => {
    const walker = document.createTreeWalker(document.querySelector(${JSON.stringify(FRONT)}), NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    const start = nodes.find((n) => n.data.includes(${JSON.stringify(from)}));
    const end = nodes.slice(nodes.indexOf(start)).find((n) => n.data.includes(${JSON.stringify(to)}));
    if (!start || !end) return false;
    getSelection().setBaseAndExtent(start, start.data.indexOf(${JSON.stringify(from)}),
      end, end.data.indexOf(${JSON.stringify(to)}) + ${to.length});
    return true;
  })()`);
  if (!found) throw new Error(`no text "${from}" … "${to}" in the page`);
}

/** The text of each range of a highlight. */
export const highlighted = (page: Page, name = "mdb-comment") =>
  page.eval<string[]>(`[...(CSS.highlights.get(${JSON.stringify(name)}) ?? [])].map(String)`);

/** Clicks in the middle of the first range of a highlight. */
export async function clickHighlight(page: Page, name = "mdb-comment", index = 0): Promise<void> {
  await page.eval(`(() => {
    const box = [...CSS.highlights.get(${JSON.stringify(name)})][${index}].getClientRects()[0];
    const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, bubbles: true };
    document.elementFromPoint(at.clientX, at.clientY).dispatchEvent(new MouseEvent("click", at));
  })(); 0`);
}

export const boxText = (page: Page) =>
  page.eval<string | null>(`document.querySelector("${FRONT} .comment-box")?.innerText ?? null`);
export const field = (page: Page) =>
  page.eval<{ text: string; focused: boolean; start: number } | null>(`(() => {
    const e = document.querySelector("${FRONT} .comment-box textarea");
    return e && { text: e.value, focused: document.activeElement === e, start: e.selectionStart };
  })()`);
export const scrollTop = (page: Page) =>
  page.eval<number>(
    `document.querySelector(".tab-pane:not(.background) .reader-scroll").scrollTop`,
  );
export const statusText = (page: Page) =>
  page.eval<string>(
    `document.querySelector(".tab-pane:not(.background) .reader .status").innerText`,
  );
