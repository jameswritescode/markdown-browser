export class History<T> {
  private entries: T[] = [];
  private index = -1;

  push(entry: T): void {
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push(entry);
    this.index = this.entries.length - 1;
  }

  replace(entry: T): void {
    if (this.index >= 0) this.entries[this.index] = entry;
  }

  back(): T | null {
    if (!this.canBack) return null;
    return this.entries[--this.index]!;
  }

  forward(): T | null {
    if (!this.canForward) return null;
    return this.entries[++this.index]!;
  }

  /** Replaces all the entries. */
  load(entries: T[], index: number): void {
    this.entries = [...entries];
    this.index = entries.length ? Math.min(Math.max(index, 0), entries.length - 1) : -1;
  }

  /** The index of the current entry, or -1 when there are no entries. */
  get position(): number {
    return this.index;
  }

  /** Every entry, back and forward. */
  all(): readonly T[] {
    return this.entries;
  }

  get current(): T | null {
    return this.entries[this.index] ?? null;
  }

  get canBack(): boolean {
    return this.index > 0;
  }

  get canForward(): boolean {
    return this.index < this.entries.length - 1;
  }
}
