import { PassThrough } from "node:stream";
import { expect, test } from "vitest";
import { onLines } from "../spike/sidecar/lines.ts";

test("a line ends only at a line feed, also when a document has other line separators", async () => {
  const stream = new PassThrough();
  const lines: string[] = [];
  const ended = new Promise<void>((done) => onLines(stream, (line) => lines.push(line), done));
  const text = '{"text":"a\u2028b\u2029c\u0085 é"}';
  const bytes = Buffer.from(`${text}\n{"n":1}\n`);
  // The chunks cut the characters and the lines at each place.
  for (const byte of bytes) stream.write(Buffer.from([byte]));
  stream.write("\nnot ended");
  stream.end();
  await ended;
  expect(lines).toEqual([text, '{"n":1}', ""]);
});
