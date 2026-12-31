import { isObject, isStartOptions, isString } from "../shared/guards.ts";
import type { StartOptions } from "../shared/types.ts";

/**
 * What the `mdb` command gives to the main process as its argument: the start options of one
 * pane, or the socket of the daemon. Null when the argument is not one of these.
 */
export function startArgument(text: string | undefined): StartOptions | { daemon: string } | null {
  let value: unknown;
  try {
    value = JSON.parse(text ?? "null");
  } catch {
    return null;
  }
  if (isObject(value) && isString(value.daemon)) return { daemon: value.daemon };
  return isStartOptions(value) ? value : null;
}
