import { SCAN_LIMIT } from "../shared/scan-limit.ts";

export interface FinderTextInput {
  mode: "filter" | "search";
  /** The text in the field, with no white space at its ends. */
  query: string;
  /** How many rows the list shows. */
  rows: number;
  /** How many documents the scan found. */
  docs: number;
  /** The scan stopped at the limit. */
  truncated: boolean;
  root: string;
}

/** The texts of the file list: the message of an empty list, the count, the keys, and the sigil. */
export function finderText({ mode, query, rows, docs, truncated, root }: FinderTextInput) {
  const search = mode === "search";
  let empty = "";
  if (docs === 0) empty = `No markdown files in ${root}`;
  else if (rows === 0 && query)
    empty = search ? `No text matches "${query}"` : `No docs match "${query}"`;
  const total = truncated
    ? `showing first ${SCAN_LIMIT.toLocaleString("en-US")} docs`
    : `${docs} docs`;
  let count = total;
  if (search)
    count = query
      ? `${rows} ${rows === 1 ? "match" : "matches"} · ${total}`
      : `search text · ${total}`;
  else if (query) count = `${rows} of ${total}`;
  return {
    empty,
    count,
    hints: search
      ? "enter open · esc back to filter"
      : "enter open · / search text · esc clear · ctrl+c quit",
    sigil: search ? "/" : "›",
  };
}
