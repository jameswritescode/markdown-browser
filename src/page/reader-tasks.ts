import type { RenderedDoc, ToggleResult } from "../shared/types.ts";
import { el } from "./dom.ts";

const TASK_BOX = "input.task-list-item-checkbox[type=checkbox][data-task]";

/** Shows a note at the end of the line of a task, before the lists in the task. */
function showNotice(box: HTMLElement, text: string): void {
  const line = box.parentElement;
  if (!line) return;
  line.querySelector(":scope > .link-notice")?.remove();
  const notice = el("span", "link-notice", text);
  const lists = line.querySelector(":scope > ul, :scope > ol");
  if (lists) lists.before(notice);
  else line.append(notice);
  setTimeout(() => notice.remove(), 4000);
}

/**
 * The task boxes of the document in a reader. A click on a box changes the file. `shown` gives the
 * document that the reader shows now.
 */
export function mountTasks(article: HTMLElement, shown: () => RenderedDoc | null) {
  // One toggle at a time: a toggle needs the stamp that the toggle before it gave.
  let queue: Promise<void> = Promise.resolve();
  let running = false;
  /** How many toggles ended. */
  let ended = 0;

  article.addEventListener("change", (event) => {
    const box = event.target as HTMLInputElement;
    const doc = shown();
    if (!doc || !box.matches?.(TASK_BOX)) return;
    // Raw HTML in the document can have a box with a number that no task has.
    const offset = doc.tasks[Number(box.dataset.task)];
    if (offset === undefined) return;
    box.blur();
    const checked = box.checked;
    queue = queue.then(async () => {
      // A new render shows the file as it is now, and its boxes can be different boxes.
      if (shown() !== doc || doc.stamp === null) return;
      running = true;
      let result: ToggleResult;
      try {
        result = await window.mdb.toggleTask(doc.path, doc.stamp, offset, checked);
      } catch {
        result = { ok: false, problem: "Cannot write to the file." };
      } finally {
        running = false;
        ended++;
      }
      if (result.ok) doc.stamp = result.stamp;
      else if (box.isConnected) {
        box.checked = !checked;
        showNotice(box, result.problem);
      }
    });
  });

  return {
    /** Enables the boxes of a new render. A stdin document has no file to change. */
    afterRender(doc: RenderedDoc) {
      if (doc.stamp === null) return;
      for (const box of article.querySelectorAll<HTMLInputElement>(TASK_BOX)) {
        box.disabled = false;
        // Only the mouse changes a box: with the focus, the page down key would change it too.
        box.tabIndex = -1;
      }
    },
    /**
     * Reads the document for a render. A toggle that wrote the file during the read makes the read
     * run again: it can have the text from before the write, and would show the box as it was,
     * with an old stamp. Null when `stale()`: a newer render started.
     */
    async read<T>(read: () => Promise<T>, stale: () => boolean): Promise<T | null> {
      for (;;) {
        const before = ended;
        const doc = await read();
        if (stale()) return null;
        if (!running && before === ended) return doc;
        await queue;
        if (stale()) return null;
      }
    },
  };
}
