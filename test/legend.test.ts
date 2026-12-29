import { parse } from "pele";
import { expect, test } from "vitest";
import { legendOf } from "../src/page/legend.ts";

const isColor = (value: string) => /^#|^rgb\(|^red$/.test(value);
const legend = (source: string) => legendOf(source, parse(source), isColor);

test("a legend line takes its swatch from the class", () => {
  expect(
    legend(`flowchart LR
  %% legend: risk = Can fail
  %%legend:focus=Changed = new
  A:::risk --> B:::focus
  classDef risk fill:#e45756,color:#fff,stroke:none
  classDef focus stroke:#4c78a8,stroke-width:3px,stroke-dasharray: 5 5`),
  ).toEqual([
    {
      label: "Can fail",
      swatch: { "background-color": "#e45756", "border-color": "transparent" },
    },
    {
      label: "Changed = new",
      swatch: {
        "border-color": "#4c78a8",
        "border-width": "min(3px, 4px)",
        "border-style": "dashed",
      },
    },
  ]);
});

test.each([
  ["state", "stateDiagram-v2\nA --> B\nclass B risk"],
  ["class", 'classDiagram\nclass risk\ncssClass "risk" risk'],
  ["er", "erDiagram\nA ||--o{ B : has\nclass B risk"],
  ["block", "block-beta\nA B\nclass B risk"],
  ["requirement", "requirementDiagram\nrequirement B {\nid: 1\n}\nclass B risk"],
])("a %s diagram has classes for the legend", (_type, source) => {
  expect(
    legend(`${source}\n%% legend: risk = Can fail\nclassDef risk fill:#e45756,stroke-width:2\n`),
  ).toEqual([
    {
      label: "Can fail",
      swatch: { "background-color": "#e45756", "border-width": "min(2px, 4px)" },
    },
  ]);
});

test("a color works in a diagram that has no classes", () => {
  expect(legend("sequenceDiagram\n%% legend: rgb(228, 87, 86) = Failure path\nA->>B: x\n")).toEqual(
    [
      {
        label: "Failure path",
        swatch: { "background-color": "rgb(228, 87, 86)", "border-color": "rgb(228, 87, 86)" },
      },
    ],
  );
});

test("a class wins over a color with the same name", () => {
  expect(
    legend("flowchart LR\n%% legend: red = Stop\nA:::red\nclassDef red fill:#e45756")[0]?.swatch,
  ).toEqual({ "background-color": "#e45756" });
});

test("a name that is not a class or a color has no swatch", () => {
  expect(legend("flowchart LR\n%% legend: rsik = Can fail\nA")).toEqual([
    { label: "Can fail", swatch: null, unknown: "rsik" },
  ]);
});

test("other comments and labels are not a legend", () => {
  expect(
    legend('flowchart LR\n%% the legend: red = Stop\n%% legend: later\nA["%% legend: red = x"]'),
  ).toEqual([]);
});
