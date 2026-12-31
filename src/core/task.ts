import { open } from "node:fs/promises";
import { isStdinKey } from "../shared/stdin-key.ts";
import type { ToggleResult } from "../shared/types.ts";
import { stampOf } from "./stamp.ts";

const CHANGED: ToggleResult = { ok: false, problem: "The file changed. Try again." };
const CANNOT_WRITE: ToggleResult = { ok: false, problem: "Cannot write to the file." };

/**
 * Ticks (`checked`) or clears one task box in the file at `path`. `stamp` and `offset` come from
 * the render of the file (`RenderedDoc`). Refuses if the file is not the file of that render.
 * Writes one byte in place, so no other part of the file can change.
 */
export async function toggleTask(
  path: string,
  stamp: string,
  offset: number,
  checked: boolean,
): Promise<ToggleResult> {
  if (isStdinKey(path)) return CANNOT_WRITE;
  let file;
  try {
    file = await open(path, "r+");
  } catch {
    return CANNOT_WRITE;
  }
  try {
    if (!Number.isInteger(offset) || offset < 1) return CHANGED;
    if (stampOf(await file.stat()) !== stamp) return CHANGED;
    // A change can keep the time and the size of the file. Then the box is possibly not here.
    const box = Buffer.alloc(3);
    const { bytesRead } = await file.read(box, 0, 3, offset - 1);
    const found = bytesRead === 3 ? box.toString("latin1") : "";
    if (checked ? found !== "[ ]" : found !== "[x]" && found !== "[X]") return CHANGED;
    await file.write(checked ? "x" : " ", offset);
    return { ok: true, stamp: stampOf(await file.stat()) };
  } catch {
    return CANNOT_WRITE;
  } finally {
    await file.close();
  }
}
