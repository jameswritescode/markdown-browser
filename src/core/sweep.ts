import { sweepInstances } from "./registry.ts";
import { sweepWaiting } from "./waiting.ts";

/**
 * Removes the files that stopped processes left in the instance folder: records, control sockets,
 * waiting records, and queue sockets. The lists do not show these files, so this is only to keep
 * the folder small. Each `mdb` command does it one time.
 */
export function sweepPanes(env: NodeJS.ProcessEnv = process.env): void {
  sweepInstances(env);
  sweepWaiting(env);
}
