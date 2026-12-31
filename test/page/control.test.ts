import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { openMessage } from "../../src/cli/deliver.ts";
import { headingWarning, reuseLine } from "../../src/cli/launch.ts";
import { parseArgs } from "../../src/core/args.ts";
import { sendControl } from "../../src/core/control.ts";
import { type InstanceInfo, listInstances, PROTOCOL } from "../../src/core/registry.ts";
import { stdinKey } from "../../src/core/stdin.ts";
import type { ControlMessage, ControlReply } from "../../src/shared/control-messages.ts";
import type { StdinContent } from "../../src/shared/remote.ts";
import { openPage, type Page } from "./page.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const PAGES = "test/fixtures/pages";

let page: Page;
let state: string;
beforeEach(() => {
  // Not in the repository: the path of a socket has a limit of about 100 characters.
  state = mkdtempSync("/tmp/mdb-control-");
});
afterEach(() => {
  page?.close();
  rmSync(state, { recursive: true, force: true });
});

/** Opens a page that mdb publishes as a pane, and gives its record from the registry. */
async function openPane(...args: string[]): Promise<InstanceInfo> {
  page = await openPage({ args, state, publish: true, width: 1000, height: 600 });
  const panes = () => listInstances({ XDG_STATE_HOME: state });
  await expect.poll(() => panes().length).toBe(1);
  return panes()[0]!;
}

/** The message that `mdb <argv>` sends to a pane, with the document from stdin if there is one. */
function message(argv: string[], content: StdinContent | null = null): ControlMessage {
  const launch = parseArgs(argv, ROOT, {});
  if ("error" in launch) throw new Error(launch.error);
  return openMessage(launch, content);
}

const piped = (title: string, text: string): StdinContent => ({
  key: stdinKey(title),
  text,
  title,
  sentAt: Date.now(),
});

/** The number of tabs, the title of the page, and the first heading of the front tab. */
const shown = () =>
  page.eval<[number, string, string | null]>(
    `[document.querySelectorAll('.tab').length, document.title, document.querySelector('.tab-pane:not(.background) .markdown-body h1')?.textContent ?? null]`,
  );
/** True when the heading with this id is at the top of the front tab. */
const atTop = (id: string) =>
  page.eval<boolean>(
    `(() => { const top = document.querySelector('.tab-pane:not(.background) #${id}')?.getBoundingClientRect().top; return top >= 0 && top < 80 })()`,
  );

test("the page is a pane in the registry, with a control socket in the state folder", async () => {
  const pane = await openPane(`${PAGES}/showcase.md`);
  expect(pane).toMatchObject({
    socket: join(state, "mdb", "instances", `${pane.pid}.sock`),
    tab: null,
    token: null,
    protocol: PROTOCOL,
  });
});

test("a pane opens a file, goes to a heading, and replaces a document for an mdb command", async () => {
  const pane = await openPane(`${PAGES}/showcase.md`);
  await expect.poll(shown).toEqual([1, "Markdown showcase", "Markdown showcase"]);

  const opened = await sendControl(pane.socket, message([`${PAGES}/usage.md`]));
  expect(opened).toEqual({ ok: true, heading: null, result: "tab" });
  await expect.poll(shown).toEqual([2, "mdb usage guide", "mdb usage guide"]);

  const heading = await sendControl(
    pane.socket,
    message([`${PAGES}/showcase.md`, "--heading", "tables"]),
  );
  expect(heading).toEqual({ ok: true, heading: true, result: "switched" });
  await expect
    .poll(async () => [...(await shown()), await atTop("tables")])
    .toEqual([2, "Markdown showcase", "Markdown showcase", true]);

  const missing = await sendControl(
    pane.socket,
    message([`${PAGES}/usage.md`, "--heading", "Nothing like this"]),
  );
  expect(missing).toEqual({ ok: true, heading: false, result: "switched" });
  if (!("ok" in missing)) throw new Error("the pane gave an error");
  expect(headingWarning(missing, "Nothing like this")).toBe(
    'mdb: no heading matches "Nothing like this"',
  );
  await expect.poll(shown).toEqual([2, "mdb usage guide", "mdb usage guide"]);

  const replaced = await sendControl(
    pane.socket,
    message(["test/fixtures/docs/README.md", "--replace"]),
  );
  expect(replaced).toEqual({ ok: true, heading: null, result: "replaced" });
  expect("ok" in replaced && reuseLine(replaced.result, "README.md")).toBe(
    "mdb: showing README.md in the mdb pane",
  );
  await expect.poll(shown).toEqual([2, "Fixture Docs", "Fixture Docs"]);
  await page.shot("replaced");
});

test("a pane shows a stdin document, updates it, and opens the file list of a folder", async () => {
  const pane = await openPane(`${PAGES}/showcase.md`);
  const first = piped("Notes", "# Notes\n\nFrom a pipe.\n");
  expect(await sendControl(pane.socket, message(["--title", "Notes"], first))).toEqual({
    ok: true,
    heading: null,
    result: "tab",
  });
  await expect.poll(shown).toEqual([2, "Notes", "Notes"]);
  expect(
    await page.eval(
      "document.querySelector('.tab-pane:not(.background) .markdown-body').innerText",
    ),
  ).toContain("From a pipe.");

  const second = piped("Notes", "# Notes\n\nFrom a later pipe.\n");
  expect(await sendControl(pane.socket, message(["--title", "Notes"], second))).toEqual({
    ok: true,
    heading: null,
    result: "updated",
  });
  await expect
    .poll(() =>
      page.eval("document.querySelector('.tab-pane:not(.background) .markdown-body').innerText"),
    )
    .toContain("From a later pipe.");
  expect((await shown())[0]).toBe(2);

  expect(await sendControl(pane.socket, message(["test/fixtures/docs"]))).toEqual({
    ok: true,
    heading: null,
    result: "tab",
  });
  await expect
    .poll(() =>
      page.eval(
        "[document.querySelectorAll('.tab').length, Boolean(document.querySelector('.tab-pane:not(.background) .finder:not([hidden])'))]",
      ),
    )
    .toEqual([3, true]);
  await page.shot("folder");
});

test("a pane answers a message that it cannot read with an error", async () => {
  const pane = await openPane(`${PAGES}/showcase.md`);
  const send = (value: object): Promise<ControlReply> =>
    sendControl(pane.socket, value as ControlMessage);
  expect(await send({ cmd: "close" })).toEqual({ error: "unknown command close" });
  expect(await send({ cmd: "open", path: 7, heading: null })).toEqual({
    error: "mdb got a message that it cannot read",
  });
  expect(await send({ cmd: "open", path: null, heading: null })).toEqual({
    error: "an open with no path needs a root",
  });
  await expect.poll(shown).toEqual([1, "Markdown showcase", "Markdown showcase"]);
});
