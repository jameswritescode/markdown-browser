import { type DiagramModel, mount, parse } from "pele";
import { el } from "./dom.ts";
import { legendOf } from "./legend.ts";

function legendNodes(source: string, model: DiagramModel): HTMLElement[] {
  const items = legendOf(source, model, (value) => CSS.supports("color", value));
  const list = el("ul", "diagram-legend");
  const errors: HTMLElement[] = [];
  for (const { label, swatch, unknown } of items) {
    if (!swatch) {
      const message = `Legend error: "${unknown}" is not a class or a color in this diagram`;
      errors.push(el("p", "diagram-error", message));
      continue;
    }
    const box = el("span", "swatch");
    for (const [property, value] of Object.entries(swatch)) box.style.setProperty(property, value);
    const item = el("li");
    item.append(box, label);
    list.append(item);
  }
  return list.childElementCount ? [list, ...errors] : errors;
}

/** Draws each Mermaid block of the document, with its legend. A block that fails shows its source. */
export function renderDiagrams(article: HTMLElement): void {
  for (const block of article.querySelectorAll<HTMLElement>("pre.mermaid")) {
    const source = block.textContent ?? "";
    const figure = el("div", "diagram");
    block.replaceWith(figure);
    try {
      const model = parse(source);
      // Pele draws again when the width changes, and it replaces all that is in its element.
      const canvas = el("div");
      figure.append(canvas);
      mount(canvas, source);
      if (!canvas.querySelector("svg")) throw new Error("no diagram was drawn");
      figure.append(...legendNodes(source, model));
    } catch (error) {
      const fallback = el("pre");
      fallback.append(el("code", undefined, source));
      const message = error instanceof Error ? error.message : String(error);
      figure.replaceChildren(fallback, el("p", "diagram-error", `Diagram error: ${message}`));
      figure.classList.add("failed");
    }
  }
}
