/** The modification time and the size of a file. It changes when the text of the file changes. */
export function stampOf(stats: { mtimeMs: number; size: number }): string {
  return `${stats.mtimeMs}:${stats.size}`;
}
