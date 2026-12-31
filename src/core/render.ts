import { open } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import hljs from "highlight.js";
import markdownIt, { type MarkdownIt, type Token } from "markdown-it";
import anchor from "markdown-it-anchor";
import footnote from "markdown-it-footnote";
import taskLists from "markdown-it-task-lists";
import sanitizeHtml from "sanitize-html";
import type { MissingDoc, OutlineItem, RenderedDoc } from "../shared/types.ts";
import { type Frontmatter, splitFrontmatter } from "./frontmatter.ts";
import { slugify } from "../shared/heading.ts";
import { safeDecode } from "./links.ts";
import { titleOf } from "./scan.ts";
import { stampOf } from "./stamp.ts";
import { type StdinDoc, docPathFor } from "./stdin.ts";

const ALERT_TYPES = ["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"] as const;
const ALERT_MARKER = new RegExp(`^\\[!(${ALERT_TYPES.join("|")})\\][ \\t]*(?:\\n|$)`, "i");
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

function highlight(md: MarkdownIt, code: string, lang: string): string {
  if (lang === "mermaid")
    return `<pre class="mermaid">${md.utils.escapeHtml(code.trimEnd())}</pre>`;
  const known = lang && hljs.getLanguage(lang);
  const body = known
    ? hljs.highlight(code, { language: lang, ignoreIllegals: true }).value
    : md.utils.escapeHtml(code);
  const langClass = known ? ` language-${md.utils.escapeHtml(lang)}` : "";
  return `<pre><code class="hljs${langClass}">${body}</code></pre>`;
}

function alertRule(md: MarkdownIt) {
  md.core.ruler.after("block", "github_alerts", (state) => {
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length; i++) {
      const open = tokens[i]!;
      if (open.type !== "blockquote_open") continue;
      const inline = tokens[i + 2];
      if (tokens[i + 1]?.type !== "paragraph_open" || inline?.type !== "inline") continue;
      const marker = ALERT_MARKER.exec(inline.content);
      if (!marker) continue;
      const type = marker[1]!.toLowerCase();
      inline.content = inline.content.slice(marker[0].length);
      const close = findClose(tokens, i);
      if (close === -1) continue;
      open.tag = "div";
      open.attrSet("class", `markdown-alert markdown-alert-${type}`);
      tokens[close]!.tag = "div";
      const title = new state.Token("html_block", "", 0);
      title.content = `<p class="markdown-alert-title">${type[0]!.toUpperCase()}${type.slice(1)}</p>\n`;
      if (inline.content.trim() === "") tokens.splice(i + 1, 3, title);
      else tokens.splice(i + 1, 0, title);
    }
  });
}

function findClose(tokens: Token[], openIndex: number): number {
  let depth = 0;
  for (let j = openIndex; j < tokens.length; j++) {
    const type = tokens[j]!.type;
    if (type === "blockquote_open") depth++;
    else if (type === "blockquote_close" && --depth === 0) return j;
  }
  return -1;
}

const TASK_BOX = '<input class="task-list-item-checkbox"';

/** Gives each task box its number, and keeps the source line of each box in `env.taskLines`. */
function taskRule(md: MarkdownIt) {
  md.core.ruler.after("github-task-lists", "task_numbers", (state) => {
    const lines: number[] = (state.env.taskLines = []);
    for (const [i, token] of state.tokens.entries()) {
      // Only the plugin gives a list item this class. Raw HTML can have the same checkbox.
      if (state.tokens[i - 2]?.attrGet("class") !== "task-list-item") continue;
      const box = token.type === "inline" ? token.children?.[0] : undefined;
      if (box?.type !== "html_inline" || !box.content.startsWith(TASK_BOX) || !token.map) continue;
      box.content = box.content.replace("<input ", `<input data-task="${lines.length}" `);
      lines.push(token.map[0]);
    }
  });
}

/**
 * The byte offset in `source` of the character between the brackets of each task box. markdown-it
 * changes the line ends in its own copy of the text, so the lines are found in the text as it is.
 */
function taskOffsets(source: string, body: string, lines: number[]): number[] {
  const starts = [0];
  for (const end of body.matchAll(/\r\n?|\n/g)) starts.push(end.index + end[0].length);
  const head = source.length - body.length;
  let from = 0;
  let bytes = 0;
  return lines.map((line) => {
    // Only quote marks, spaces, list markers, and footnote labels come before the box. A label
    // starts with "[^" and has no "]" in it, so the first "[" after the labels is the box.
    let at = body.indexOf("[", starts[line]!);
    while (body[at + 1] === "^") at = body.indexOf("[", body.indexOf("]", at));
    const to = head + at + 1;
    // The boxes of footnotes come last, so their places can be before the place of the last box.
    if (to < from) from = bytes = 0;
    bytes += Buffer.byteLength(source.slice(from, to));
    from = to;
    return bytes;
  });
}

function createMarkdown(): MarkdownIt {
  const md: MarkdownIt = markdownIt({
    html: true,
    linkify: true,
    highlight: (code, lang) => highlight(md, code, lang),
  });
  md.use(footnote);
  md.use(taskLists, { enabled: false });
  taskRule(md);
  md.use(anchor, { slugify, uniqueSlugStartIndex: 1 });
  alertRule(md);
  return md;
}

const markdown = createMarkdown();

/** On an empty element before a block of text: the source lines of the block, as `start:end`. */
export const LINES_ATTRIBUTE = "data-mdb-lines";

function sanitize(html: string, docPath: string): string {
  const docDir = dirname(docPath);
  return sanitizeHtml(html, {
    allowedTags: [
      ...sanitizeHtml.defaults.allowedTags,
      "img",
      "details",
      "summary",
      "input",
      "del",
      "s",
      "ins",
      "kbd",
      "picture",
      "source",
    ],
    allowedAttributes: {
      "*": ["class", "id", "title", "aria-hidden", "aria-label", "role", "align"],
      a: ["href", "name", "target", "rel"],
      img: ["src", "alt", "width", "height", "loading"],
      source: ["srcset", "media", "type"],
      input: ["type", "checked", "disabled", "data-task"],
      th: ["style"],
      td: ["style"],
      ol: ["start"],
      li: ["value"],
      wbr: [LINES_ATTRIBUTE],
    },
    allowedStyles: {
      th: { "text-align": [/^(left|right|center)$/] },
      td: { "text-align": [/^(left|right|center)$/] },
    },
    allowedSchemes: ["http", "https", "mailto", "file"],
    allowedSchemesByTag: { img: ["http", "https", "file", "data"] },
    transformTags: {
      img: (tagName, attribs) => {
        const src = attribs.src;
        if (src && !SCHEME.test(src) && !src.startsWith("//")) {
          const local = safeDecode(src.split(/[?#]/)[0]!);
          const path = local.startsWith("/") ? local : resolve(docDir, local);
          attribs.src = pathToFileURL(path).href;
        }
        return { tagName, attribs };
      },
    },
  });
}

/**
 * Puts an empty element with the source lines before each token that has text. An attribute on
 * the block itself does not work: a code block drops it, and raw HTML has no place for it.
 */
function markLines(tokens: Token[]): Token[] {
  const marked: Token[] = [];
  const around: ([number, number] | null)[] = [null];
  // markdown-it gives no lines to the text of an inline footnote. It has the lines of its number.
  const noteLines = new Map<unknown, [number, number] | null>();
  for (const token of tokens) {
    if (token.nesting < 0) around.pop();
    const note = token.type === "footnote_open" ? noteLines.get(token.meta?.id) : null;
    const lines = token.map ?? note ?? around.at(-1) ?? null;
    if (token.nesting > 0) around.push(lines);
    for (const child of token.children ?? [])
      if (child.type === "footnote_ref" && !noteLines.has(child.meta?.id))
        noteLines.set(child.meta?.id, lines);
    if (token.nesting === 0 && lines) {
      const mark = new (token.constructor as typeof Token)("html_block", "", 0);
      mark.content = `<wbr ${LINES_ATTRIBUTE}="${lines[0]}:${lines[1]}">`;
      marked.push(mark);
    }
    marked.push(token);
  }
  return marked;
}

/**
 * The HTML of the document without its frontmatter, with `LINES_ATTRIBUTE` marks. The lines in
 * the marks count from 0, and line 0 is `firstLine` in the file.
 */
export function renderWithLines(
  source: string,
  docPath: string,
): { html: string; firstLine: number } {
  const { body } = splitFrontmatter(source);
  const env = {};
  const tokens = markLines(markdown.parse(body, env));
  const head = source.slice(0, source.length - body.length);
  return {
    html: sanitize(markdown.renderer.render(tokens, markdown.options, env), docPath),
    firstLine: 1 + (head.match(/\r\n?|\n/g)?.length ?? 0),
  };
}

function outlineOf(tokens: Token[]): OutlineItem[] {
  const outline: OutlineItem[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const id = token.type === "heading_open" ? token.attrGet("id") : null;
    if (typeof id !== "string") continue;
    const text = (tokens[i + 1]?.children ?? [])
      .filter((child) => child.type === "text" || child.type === "code_inline")
      .map((child) => child.content)
      .join("");
    outline.push({ level: Number(token.tag.slice(1)), text, id });
  }
  return outline;
}

function frontmatterValue(value: unknown): string {
  if (Array.isArray(value))
    return value.map((item) => `<span class="fm-item">${frontmatterValue(item)}</span>`).join("");
  if (value === null || value === undefined) return "";
  if (typeof value === "object")
    return `<code>${markdown.utils.escapeHtml(JSON.stringify(value))}</code>`;
  return markdown.utils.escapeHtml(String(value));
}

function frontmatterHtml(frontmatter: Frontmatter | null): string {
  if (!frontmatter) return "";
  if ("raw" in frontmatter)
    return `<pre class="frontmatter-raw"><code>${markdown.utils.escapeHtml(frontmatter.raw)}</code></pre>\n`;
  const rows = Object.entries(frontmatter.data).map(
    ([key, value]) =>
      `<div class="fm-row"><span class="fm-key">${markdown.utils.escapeHtml(key)}</span><span class="fm-value">${frontmatterValue(value)}</span></div>`,
  );
  return `<div class="frontmatter">${rows.join("")}</div>\n`;
}

export function renderMarkdown(
  source: string,
  docPath: string,
  titleOverride: string | null = null,
): RenderedDoc {
  const { frontmatter, body } = splitFrontmatter(source);
  const env: { taskLines?: number[] } = {};
  const tokens = markdown.parse(body, env);
  const html =
    frontmatterHtml(frontmatter) + markdown.renderer.render(tokens, markdown.options, env);
  return {
    path: docPath,
    title: titleOverride ?? titleOf(source, basename(docPath)),
    html: sanitize(html, docPath),
    outline: outlineOf(tokens),
    stamp: null,
    tasks: taskOffsets(source, body, env.taskLines ?? []),
  };
}

export async function loadDoc(path: string): Promise<RenderedDoc | MissingDoc> {
  let bytes: Buffer;
  let stamp: string;
  try {
    const file = await open(path);
    try {
      // The stamp comes first: if the file changes during the read, the stamp is the old one.
      stamp = stampOf(await file.stat());
      bytes = await file.readFile();
    } finally {
      await file.close();
    }
  } catch {
    return { missing: true, path };
  }
  const source = bytes.toString("utf8");
  const doc = renderMarkdown(source, path);
  // In a file that is not UTF-8, the text is not the bytes of the file, and the offsets are wrong.
  if (!Buffer.from(source).equals(bytes)) return { ...doc, tasks: [] };
  return { ...doc, stamp };
}

/** Renders a stdin document under its key, with URLs resolved against the caller's folder. */
export function renderStdinDoc(key: string, doc: StdinDoc): RenderedDoc {
  const title = doc.title ?? titleOf(doc.text, "stdin");
  return { ...renderMarkdown(doc.text, docPathFor(doc), title), path: key, tasks: [] };
}
