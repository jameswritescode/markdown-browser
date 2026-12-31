import { contextBridge, ipcRenderer } from "@zenbu-labs/pixel/electron";
import {
  INVOKE,
  type Invoke,
  type MdbBridge,
  PUSH,
  type Push,
  type PushArgs,
  SEND,
  type Send,
} from "../shared/bridge.ts";

const invoke =
  <K extends Invoke>(name: K) =>
  (...args: Parameters<MdbBridge[K]>) =>
    ipcRenderer.invoke(INVOKE[name], ...args) as ReturnType<MdbBridge[K]>;

const send =
  <K extends Send>(name: K) =>
  (...args: Parameters<MdbBridge[K]>): void =>
    ipcRenderer.send(SEND[name], ...args);

// One IPC listener for each event: each tab has a reader, and Node warns past ten listeners.
function subscribe<K extends Push>(name: K) {
  type Listener = (...args: PushArgs<K>) => void;
  const listeners = new Set<Listener>();
  ipcRenderer.on(PUSH[name], (_event: unknown, ...args: unknown[]) => {
    for (const listener of listeners) listener(...(args as PushArgs<K>));
  });
  return (listener: Listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
}

const bridge: MdbBridge = {
  start: invoke("start"),
  scan: invoke("scan"),
  search: invoke("search"),
  render: invoke("render"),
  classifyLink: invoke("classifyLink"),
  putStdin: invoke("putStdin"),
  forgetStdin: send("forgetStdin"),
  watch: send("watch"),
  onChanged: subscribe("onChanged"),
  watchFolders: send("watchFolders"),
  onFolderChanged: subscribe("onFolderChanged"),
  openExternal: invoke("openExternal"),
  toggleTask: invoke("toggleTask"),
  comments: invoke("comments"),
  changeComments: invoke("changeComments"),
  onCommentsChanged: subscribe("onCommentsChanged"),
  onCommentRequest: subscribe("onCommentRequest"),
  reveal: send("reveal"),
  copy: send("copy"),
  ready: send("ready"),
  quit: send("quit"),
};

contextBridge.exposeInMainWorld("mdb", bridge);
