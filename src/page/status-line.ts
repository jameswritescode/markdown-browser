import type { CommentCounts } from "../shared/comments-state.ts";
import { isStdinKey } from "../shared/stdin-key.ts";
import type { FindState } from "./find.ts";

export interface StatusInput {
  /** The document of the reader: a file or a stdin key. Null when the reader has none. */
  path: string | null;
  /** The folder of the tab. */
  root: string;
  /** The document that the reader shows. Null when its file is missing, or before it renders. */
  doc: { title: string } | null;
  /** How far down the reader is, from 0 to 100. */
  percent: number;
  /** The place of the tab, such as "2 of 5", or "". */
  tab: string;
  notice: string;
  find: FindState;
  /** The keys of the open comment or of the comments sidebar, or null. */
  comments: { counts: CommentCounts; hints: string | null };
  /** The keys of the tabs, starting with " · ", or "". */
  tabHints: string;
}

export interface StatusLine {
  where: string;
  /** False when the find field has the place of `where`. */
  showWhere: boolean;
  comments: string;
  showComments: boolean;
  /** The text next to the find field. */
  findCount: string;
  hints: string;
}

/** The comments for the status line, such as "2 open · 1 new", or "". */
function commentCounts({ open, fresh, drafts, resolved }: CommentCounts): string {
  const parts = [
    open && `${open} open`,
    fresh && `${fresh} new`,
    drafts && `${drafts} ${drafts === 1 ? "draft" : "drafts"}`,
  ].filter(Boolean);
  if (!parts.length && resolved) parts.push(`${resolved} resolved`);
  return parts.join(" · ");
}

/**
 * The texts of the status line of a reader. The keys come from the first of these that applies:
 * the find field, the comments, the matches of find, the document.
 */
export function statusLine(input: StatusInput): StatusLine {
  const { path, root, doc, find, notice, tab } = input;
  const stdin = path !== null && isStdinKey(path);
  const matches = find.count > 0;
  const match = `${find.at + 1} of ${find.count}`;
  let where = "";
  if (path !== null) {
    const inRoot = path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
    const name = stdin ? (doc?.title ?? "stdin") : inRoot;
    where = `${name} · ${tab ? `${tab} · ` : ""}${doc ? `${input.percent}%` : "missing"}`;
  }
  if (notice) where += ` · ${notice}`;
  if (!find.open && matches) where = `/${find.query} · ${match}`;
  const comments = commentCounts(input.comments.counts);
  const commentHints = doc ? input.comments.hints : null;
  let hints: string;
  if (find.open) hints = "enter done · esc cancel";
  else if (commentHints) hints = commentHints;
  else if (matches) hints = "n next · N previous · esc clear";
  else if (doc)
    hints = `/ find · ${stdin ? "" : "c comment · "}esc files · ctrl+b outline · ctrl+[ back`;
  else hints = "esc files";
  if (!find.open && !matches && !commentHints) hints += input.tabHints;
  return {
    where,
    showWhere: !find.open,
    comments,
    showComments: !find.open && doc !== null && comments !== "",
    findCount: find.query ? (matches ? match : "no matches") : "",
    hints,
  };
}
