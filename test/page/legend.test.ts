import { afterEach, expect, test } from "vitest";
import { makeFiles, openPage, type Page } from "./page.ts";

let page: Page;
afterEach(() => page?.close());

const fence = (source: string) => `\`\`\`mermaid\n${source}\n\`\`\`\n`;

test("a diagram shows its legend below it", async () => {
  makeFiles({
    "build/page-files/legend/doc.md": `# Legend\n\n${fence(`flowchart LR
  %% legend: focus = Changed in this PR
  %% legend: risk = Can fail
  %% legend: rsik = Typo
  A[Request] --> B[Cache]:::focus --> C[Database]:::risk
  classDef focus stroke:#4c78a8,stroke-width:3px,stroke-dasharray:5 5
  classDef risk fill:#e45756,color:#fff`)}\n${fence(`sequenceDiagram
  %% legend: #e45756 = Failure path
  A->>B: request
  rect rgb(228, 87, 86)
    B-->>A: error
  end`)}\n${fence("flowchart LR\n  A --> B")}\nText after the diagrams.\n`,
  });
  page = await openPage({ args: ["build/page-files/legend/doc.md"], width: 900, height: 900 });
  const legends = () =>
    page.eval(`[...document.querySelectorAll('.diagram')].map((d) => [
      !!d.querySelector('svg'),
      [...d.querySelectorAll('.diagram-legend li')].map((li) => {
        const swatch = li.querySelector('.swatch');
        const s = swatch && getComputedStyle(swatch);
        return [li.textContent, s && [s.backgroundColor, s.borderTopStyle, s.borderTopWidth]];
      }),
      d.querySelector('.diagram-error')?.textContent ?? null,
    ])`);
  await expect.poll(legends).toEqual([
    [
      true,
      [
        ["Changed in this PR", [expect.any(String), "dashed", "3px"]],
        ["Can fail", ["rgb(228, 87, 86)", "solid", "1px"]],
      ],
      'Legend error: "rsik" is not a class or a color in this diagram',
    ],
    [true, [["Failure path", ["rgb(228, 87, 86)", "solid", "1px"]]], null],
    [true, [], null],
  ]);
  expect(
    await page.eval(`(() => {
      const d = document.querySelector('.diagram');
      return d.querySelector('.diagram-legend').getBoundingClientRect().top >= d.querySelector('svg').getBoundingClientRect().bottom;
    })()`),
  ).toBe(true);
  await page.shot("legend");
});
