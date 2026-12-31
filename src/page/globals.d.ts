import type {} from "@zenbu-labs/pixel/preload";
import type { MdbBridge } from "../shared/bridge.ts";
import type { MdbRemote } from "../shared/remote.ts";

declare global {
  interface Window {
    mdb: MdbBridge;
    mdbRemote: MdbRemote;
  }
}
