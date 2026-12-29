import type { DiagramModel } from "pele";

export interface LegendItem {
  label: string;
  /** CSS for the swatch, or null when the name is not a class or a color. */
  swatch: Record<string, string> | null;
  unknown?: string;
}

const LEGEND_LINE = /^[ \t]*%%[ \t]*legend:[ \t]*([^=\r\n]+?)[ \t]*=[ \t]*(\S.*?)[ \t]*$/gm;

/**
 * Reads the `%% legend: name = label` comments of a diagram. The name is a `classDef` class of the
 * diagram, or a color.
 */
export function legendOf(
  source: string,
  model: DiagramModel,
  isColor: (value: string) => boolean,
): LegendItem[] {
  return [...source.matchAll(LEGEND_LINE)].map(([, name = "", label = ""]) => {
    const styles = classStyles(model, name);
    if (styles) return { label, swatch: swatchOf(styles) };
    if (isColor(name)) return { label, swatch: { "background-color": name, "border-color": name } };
    return { label, swatch: null, unknown: name };
  });
}

function classStyles(model: DiagramModel, name: string): string[] | undefined {
  // In a class diagram, `classes` has the boxes, and `styleClasses` has the classDef classes.
  const classes =
    "styleClasses" in model ? model.styleClasses : "classes" in model ? model.classes : undefined;
  if (!(classes instanceof Map)) return undefined;
  return (classes as Map<string, { styles?: string[] }>).get(name)?.styles;
}

function swatchOf(styles: string[]): Record<string, string> {
  const swatch: Record<string, string> = {};
  // A class diagram gives all the styles in one string. Do not split at the commas in rgb().
  for (const style of styles.flatMap((s) => s.split(/,(?![^(]*\))/))) {
    const colon = style.indexOf(":");
    const property = style.slice(0, colon).trim();
    const value = style.slice(colon + 1).trim();
    const color = value === "none" ? "transparent" : value;
    if (property === "fill") swatch["background-color"] = color;
    else if (property === "stroke") swatch["border-color"] = color;
    else if (property === "stroke-width")
      swatch["border-width"] = `min(${/^[\d.]+$/.test(value) ? `${value}px` : value}, 4px)`;
    else if (property === "stroke-dasharray" && !/^(none|0)$/.test(value))
      swatch["border-style"] = "dashed";
  }
  return swatch;
}
