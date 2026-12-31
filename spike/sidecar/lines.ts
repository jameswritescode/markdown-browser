/**
 * Gives each line of `stream`. A line ends only at a line feed. Node's readline also ends a line
 * at U+2028 and U+2029, which JSON does not escape, so a document can have them.
 */
export function onLines(
  stream: NodeJS.ReadableStream,
  onLine: (line: string) => void,
  onEnd: () => void,
): void {
  let parts: string[] = [];
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    let from = 0;
    for (let end = chunk.indexOf("\n"); end >= 0; end = chunk.indexOf("\n", from)) {
      const line = parts.join("") + chunk.slice(from, end);
      parts = [];
      from = end + 1;
      onLine(line);
    }
    if (from < chunk.length) parts.push(chunk.slice(from));
  });
  stream.on("end", onEnd);
}
