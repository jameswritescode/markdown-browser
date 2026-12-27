import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "vitest";
import { loadDoc, renderMarkdown, renderStdinDoc } from "../src/core/render.ts";
import { FIX, FIXTURES } from "./helpers.ts";

const doc = renderMarkdown(readFileSync(FIX("README.md"), "utf8"), FIX("README.md"));

test("renders GitHub-flavoured blocks", () => {
  expect(doc.html).toContain("<table");
  expect(doc.html).toMatch(/<input[^>]*\btype="checkbox"[^>]*>/);
  expect(doc.html).toMatch(/<input(?=[^>]*\btype="checkbox")(?=[^>]*\bdisabled)[^>]*>/);
  expect(doc.html).toContain('class="footnotes');
});

test("renders GitHub alerts", () => {
  expect(doc.html).toContain('class="markdown-alert markdown-alert-note"');
  expect(doc.html).toContain('class="markdown-alert markdown-alert-warning"');
  expect(doc.html).toContain('<p class="markdown-alert-title">Note</p>');
  expect(doc.html).not.toContain("[!NOTE]");
  expect(doc.html).toContain("<blockquote>\n<p>A plain quote.</p>");
});

test("highlights code and leaves mermaid source for Pele", () => {
  expect(doc.html).toContain('class="hljs');
  expect(doc.html).toMatch(/<pre class="mermaid">flowchart LR\n {2}A\[Markdown\] --&gt; B\[Pele\]/);
});

test("leaves code blocks with no language uncoloured", () => {
  const r = renderMarkdown("```\nplain text\n  keeps its spaces\n```\n", FIX("README.md"));
  expect(r.html).toContain('<pre><code class="hljs">plain text\n  keeps its spaces\n</code></pre>');
});

test("resolves relative images and keeps remote ones", () => {
  expect(doc.html).toContain(`src="${pathToFileURL(FIX("image.png")).href}"`);
  expect(doc.html).toContain('src="https://example.com/a.png"');
});

test("sanitizes scripts but keeps details", () => {
  expect(doc.html).not.toContain("<script");
  expect(doc.html).toContain("<details>");
});

test("builds an outline with unique ids", () => {
  expect(doc.outline[0]).toEqual({ level: 1, text: "Fixture Docs", id: "fixture-docs" });
  expect(new Set(doc.outline.map((o) => o.id)).size).toBe(doc.outline.length);
  expect(doc.html).toContain('id="fixture-docs"');
  expect(doc.title).toBe("Fixture Docs");
  expect(doc.path).toBe(FIX("README.md"));
});

test("loadDoc renders a file, or reports it missing", async () => {
  expect(((await loadDoc(FIX("README.md"))) as { title: string }).title).toBe("Fixture Docs");
  expect(await loadDoc(FIX("gone.md"))).toEqual({ missing: true, path: FIX("gone.md") });
});

test("malformed percent-encoding in an image does not break the document", () => {
  const r = renderMarkdown('# T\n\n<img src="100%.png">\n', FIX("README.md"));
  expect(r.title).toBe("T");
  expect(r.html).toContain("<img");
});

test("image query strings and hashes are dropped from local paths", () => {
  const r = renderMarkdown("![x](image.png?raw=true)\n\n![y](image.png#light)\n", FIX("README.md"));
  const href = pathToFileURL(FIX("image.png")).href;
  expect(r.html.match(new RegExp(`src="${href}"`, "g"))).toHaveLength(2);
});

test("a title override wins over the document's own title", () => {
  const given = renderMarkdown("# Own\n\n![i](img.png)\n", "/w/stdin.md", "Given");
  expect(given.title).toBe("Given");
  expect(given.html).toMatch(/src="file:\/\/\/w\/img\.png/);
  expect(renderMarkdown("# Own\n", "/w/stdin.md").title).toBe("Own");
});

test("a stdin document renders under its key, with links from its base folder", () => {
  const doc = { text: "[u](usage.md)\n", title: null, base: "/w/docs" };
  const rendered = renderStdinDoc("stdin:abc", doc);
  expect(rendered.path).toBe("stdin:abc");
  expect(rendered.title).toBe("stdin");
  expect(rendered.html).toContain('href="usage.md"');
  expect(renderStdinDoc("stdin:abc", { ...doc, text: "# Notes\n" }).title).toBe("Notes");
  expect(renderStdinDoc("stdin:title:T", { ...doc, title: "T" }).title).toBe("T");
});

const TASKS =
  "\uFEFF---\ntitle: T\n---\n# T é\r\n\r\n- [ ] one\r\n- [x] two\r\n  - [X] nested\r\n\r\n> 1. [ ] quoted\r\n\r\n-\r\n  [ ] late\r\n\r\n* [ ] [link](a.md) `[x]`\r\n\r\n- [ ]no space\r\n- plain [ ] item\r\n";

test("gives the byte offset of each task box, and numbers the boxes", () => {
  const r = renderMarkdown(TASKS, FIX("tasks.md"));
  const bytes = Buffer.from(TASKS);
  expect(r.tasks.map((at) => bytes.subarray(at - 1, at + 2).toString())).toEqual([
    "[ ]",
    "[x]",
    "[X]",
    "[ ]",
    "[ ]",
    "[ ]",
  ]);
  const boxes = [...r.html.matchAll(/<input[^>]*>/g)].map((m) => m[0]);
  expect(boxes.map((b) => /data-task="(\d+)"/.exec(b)?.[1])).toEqual([
    "0",
    "1",
    "2",
    "3",
    "4",
    "5",
  ]);
  expect(boxes.every((b) => /\bdisabled\b/.test(b))).toBe(true);
  expect(r.stamp).toBeNull();
});

test("a file document has the stamp of its file, and a stdin document has no stamp and no tasks", async () => {
  const doc = await loadDoc(FIX("README.md"));
  if ("missing" in doc) throw new Error("missing");
  const stats = statSync(FIX("README.md"));
  expect(doc.stamp).toBe(`${stats.mtimeMs}:${stats.size}`);
  expect(doc.tasks.length).toBeGreaterThan(0);
  const stdin = renderStdinDoc("stdin:x", { text: "- [ ] a\n", title: null, base: FIXTURES });
  expect([stdin.stamp, stdin.tasks]).toEqual([null, []]);
});

test("a file that is not UTF-8 has no stamp and no tasks, so its boxes cannot change it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mdb-render-"));
  try {
    // Latin-1: each accented letter is one byte, and is not valid UTF-8.
    const file = join(dir, "latin1.md");
    writeFileSync(file, Buffer.from("caf\xe9 na\xefve\n\n- [ ] a\n- [ ] b\n", "latin1"));
    const doc = await loadDoc(file);
    if ("missing" in doc) throw new Error("missing");
    expect([doc.stamp, doc.tasks]).toEqual([null, []]);
    expect(doc.html).toContain("task-list-item-checkbox");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a checkbox from raw HTML is not a task box", () => {
  const source =
    '<input class="task-list-item-checkbox" type="checkbox"> fake\n\n    code [ ] sample\n\n- <input class="task-list-item-checkbox" checked type="checkbox"> in a list [x]\n- [ ] real\n';
  const r = renderMarkdown(source, FIX("tasks.md"));
  expect(r.tasks).toEqual([Buffer.byteLength(source.slice(0, source.indexOf("[ ] real") + 1))]);
  expect(r.html.match(/data-task=/g)).toHaveLength(1);
});

/** The text after each task box in the page, with the byte offset that the page has for the box. */
function taskPlaces(source: string): Record<string, number | undefined> {
  const r = renderMarkdown(source, FIX("tasks.md"));
  const boxes = r.html.matchAll(/<input[^>]*data-task="(\d+)"[^>]*>\s*(\w+)/g);
  return Object.fromEntries([...boxes].map((m) => [m[2]!, r.tasks[Number(m[1])]]));
}

const boxAt = (source: string, text: string) =>
  Buffer.byteLength(source.slice(0, source.search(new RegExp(`\\[[ xX]\\] ${text}`)) + 1));

test("a task on the first line of a footnote has the place of its box, not of the footnote label", () => {
  const source =
    "é[^a] [^[x] [^c]\n\n[^a]: - [ ] first\n    - [x] second\n\n[^[x]: - [x] label\n\n- [ ] body\n\n[^c]: Text.\n\n    - [X] later\n";
  expect(taskPlaces(source)).toEqual(
    Object.fromEntries(
      ["first", "second", "label", "body", "later"].map((text) => [text, boxAt(source, text)]),
    ),
  );
});

test("a task in a loose list has the place of its box", () => {
  const source = "- [ ] one\n\n  More text [x] here.\n\n- [x] two\n\n1. [ ] three\n";
  expect(taskPlaces(source)).toEqual(
    Object.fromEntries(["one", "two", "three"].map((text) => [text, boxAt(source, text)])),
  );
});
