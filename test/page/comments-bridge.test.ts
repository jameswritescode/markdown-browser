import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { afterEach, expect, test } from "vitest";
import { commentsCommand } from "../../src/cli/comments.ts";
import { makeFiles, openPage, type Page } from "./page.ts";

let page: Page;
let state = "";
afterEach(() => {
  page?.close();
  rmSync(state, { recursive: true, force: true });
});

test("the page changes the comments, and hears of a change from the command line", async () => {
  const doc = "build/page-files/bridge/doc.md";
  makeFiles({ [doc]: "# Bridge\n\nSome words here.\n" });
  state = mkdtempSync(join(tmpdir(), "mdb-state-"));
  page = await openPage({ args: [doc], state });
  const path = JSON.stringify(resolve(doc));
  const anchor = { quote: "words", before: "Some ", after: " here.", heading: "Bridge" };
  const change = JSON.stringify({ kind: "add", anchor, text: "Why?", draftId: null });

  const added = await page.eval<{ ok: boolean; id: string }>(
    `mdb.changeComments(${path}, ${change})`,
  );
  expect(added).toMatchObject({ ok: true });
  expect(await page.eval(`mdb.comments(${path})`)).toMatchObject({
    path: realpathSync(doc),
    threads: [{ id: added.id, anchor, messages: [{ author: "user", text: "Why?" }] }],
  });

  await page.eval("window.heard = 0; mdb.onCommentsChanged(() => window.heard++); 0");
  await new Promise((done) => setTimeout(done, 300));
  const before = await page.eval<number>("window.heard");
  const result = await commentsCommand(["reply", `${added.id}.1`, "Because"], {
    cwd: resolve("."),
    env: { XDG_STATE_HOME: state },
    stdin: Readable.from([]),
  });
  expect(result).toMatchObject({ code: 0 });
  await expect.poll(() => page.eval("window.heard")).toBe(before + 1);

  expect(await page.eval(`mdb.changeComments("stdin:x", ${change})`)).toMatchObject({
    ok: false,
    reason: "failed",
  });
  expect(await page.eval(`mdb.comments("stdin:x")`)).toMatchObject({ problem: expect.any(String) });
});
