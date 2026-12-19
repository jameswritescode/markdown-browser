const NAME = "mdb";
const TITLE_MAX = 100;

/**
 * The title that mdb gives the terminal for a page title. A document sets the page title, so
 * control characters are removed: they could end the title sequence and start a different one.
 */
export function terminalTitle(pageTitle: string): string {
  const text = pageTitle
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text === NAME) return NAME;
  const chars = [...text];
  const shown = chars.length > TITLE_MAX ? `${chars.slice(0, TITLE_MAX - 1).join("")}…` : text;
  return `${NAME} · ${shown}`;
}
