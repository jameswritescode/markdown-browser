// The page side of the tgk spike. It gives the page `window.mdb` and `window.pixel`, which the
// Electron preload and pixel give it in the real mdb. Calls go to the host with tgk's page
// bridge (`window.tgk.postMessage`), and the host answers with `window.__mdbHost(message)`.
(() => {
  "use strict";
  let nextId = 1;
  const pending = new Map();
  const listeners = {
    changed: new Set(),
    "folder-changed": new Set(),
    "comments-changed": new Set(),
  };

  // tgk puts `window.tgk` in the page after the load. Calls before that wait.
  const bridge = new Promise((resolve) => {
    const look = () => (window.tgk ? resolve(window.tgk) : setTimeout(look, 2));
    look();
  });
  const post = (message) => void bridge.then((tgk) => tgk.postMessage(message));

  const call = (method, ...args) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      post({ id, method, args });
    });
  const tell = (method, ...args) => post({ method, args });
  const on = (event) => (cb) => {
    listeners[event].add(cb);
    return () => listeners[event].delete(cb);
  };

  // An open of a different mdb command. The page has `mdbRemote` before it calls `ready`.
  const open = ({ open: number, request }) =>
    window.mdbRemote.open(request).then(
      (result) => tell("opened", number, result),
      (error) => tell("opened", number, null, String(error?.message ?? error)),
    );

  window.__mdbHost = (message) => {
    if (message.open) return void open(message);
    if (message.event) {
      for (const cb of listeners[message.event] ?? []) cb(...(message.args ?? []));
      return;
    }
    const waiting = pending.get(message.id);
    if (!waiting) return;
    pending.delete(message.id);
    if ("error" in message) waiting.reject(new Error(message.error));
    else waiting.resolve(message.result);
  };

  // The host gives the terminal colors in the address of the page.
  const theme = JSON.parse(new URLSearchParams(location.search).get("theme") ?? "null");
  window.pixel = { theme: () => theme, onTheme: () => () => {}, quit: () => tell("quit") };

  window.mdb = {
    start: () => call("start"),
    scan: (root) => call("scan", root),
    search: (root, query) => call("search", root, query),
    render: (path) => call("render", path),
    classifyLink: (href, docPath) => call("classifyLink", href, docPath),
    putStdin: (key, doc) => call("putStdin", key, doc),
    forgetStdin: (keys) => tell("forgetStdin", keys),
    watch: (paths) => tell("watch", paths),
    onChanged: on("changed"),
    watchFolders: (roots) => tell("watchFolders", roots),
    onFolderChanged: on("folder-changed"),
    openExternal: (url) => call("openExternal", url),
    toggleTask: (path, stamp, offset, checked) => call("toggleTask", path, stamp, offset, checked),
    comments: (path) => call("comments", path),
    changeComments: (path, change) => call("changeComments", path, change),
    onCommentsChanged: on("comments-changed"),
    // The right-click menu of Electron sends this. The spike has no menu.
    onCommentRequest: () => () => {},
    reveal: (path) => tell("reveal", path),
    // The host gives the text to the terminal, which has the clipboard of the user.
    copy: (text) => tell("copy", text),
    ready: () => tell("ready"),
    quit: () => tell("quit"),
  };

  // The main process of mdb does this for cmd+c. tgk does ctrl+c itself.
  const selected = () => {
    const field = document.activeElement;
    return typeof field?.selectionStart === "number"
      ? field.value.slice(field.selectionStart, field.selectionEnd)
      : String(getSelection());
  };
  window.addEventListener("keydown", (event) => {
    if (!event.metaKey || event.key !== "c") return;
    // Ladybird can also copy for cmd+c, but the key of its copy command depends on the platform.
    event.preventDefault();
    const text = selected();
    if (text) window.mdb.copy(text);
  });

  window.addEventListener("error", (event) => console.error("page error:", event.message));
  window.addEventListener("unhandledrejection", (event) =>
    console.error("page rejection:", String(event.reason?.stack ?? event.reason)),
  );
})();
