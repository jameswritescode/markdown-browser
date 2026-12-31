import { contextBridge, ipcRenderer } from "@zenbu-labs/pixel/electron";
import "../main/preload.ts";
import { PUSH } from "../shared/bridge.ts";

const flag = process.argv.find((arg) => arg.startsWith("--mdb-page-theme="));
const theme = flag ? JSON.parse(decodeURIComponent(flag.slice("--mdb-page-theme=".length))) : null;

contextBridge.exposeInMainWorld("pixel", {
  theme: () => theme,
  onTheme: () => () => {},
  quit: () => {},
});

// Lets a page test send an event at a set time, as the main process can.
contextBridge.exposeInMainWorld("mdbTest", {
  changed: (path: string) => ipcRenderer.emit(PUSH.onChanged, {}, path),
  commentRequest: () => ipcRenderer.emit(PUSH.onCommentRequest, {}),
});
