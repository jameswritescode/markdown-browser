import type { WebContents } from "@zenbu-labs/pixel/electron";
import type { MdbRemote } from "../shared/remote.ts";

/** Each call of the page, as the main process makes it: `undefined` when the page has no remote yet. */
type Remote = {
  [K in keyof MdbRemote]: (
    ...args: Parameters<MdbRemote[K]>
  ) => Promise<Awaited<ReturnType<MdbRemote[K]>> | undefined>;
};

/** Calls `window.mdbRemote` in the page. */
export function remote(contents: Pick<WebContents, "executeJavaScript">): Remote {
  const call = (name: keyof MdbRemote, ...args: unknown[]) =>
    contents.executeJavaScript(
      `window.mdbRemote?.${name}(${args.map((arg) => JSON.stringify(arg)).join(", ")})`,
    );
  return {
    open: (request) => call("open", request),
    snapshot: () => call("snapshot"),
    restore: (snapshot) => call("restore", snapshot),
    selection: () => call("selection"),
  };
}
