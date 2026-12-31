import { mkdirSync, rmSync } from "node:fs";
import { createConnection, createServer, type Server } from "node:net";
import { dirname } from "node:path";
import {
  type ControlMessage,
  controlMessage,
  type ControlReply,
  controlReply,
  type OpenMessage,
} from "../shared/control-messages.ts";
import type { OpenRequest } from "../shared/remote.ts";

/** Fills in what an older mdb leaves out: the file's folder, and a new tab. */
export function openRequest(message: OpenMessage): OpenRequest {
  const root = message.root ?? (message.path === null ? null : dirname(message.path));
  if (root === null) throw new Error("an open with no path needs a root");
  return {
    path: message.path,
    root,
    heading: message.heading,
    mode: message.mode === "replace" ? "replace" : "tab",
    ...(message.content ? { content: message.content } : {}),
    ...(message.token ? { token: message.token } : {}),
  };
}

export function serveControl(
  socket: string,
  handle: (message: ControlMessage) => Promise<ControlReply>,
  idleMs = 5000,
): Promise<Server> {
  mkdirSync(dirname(socket), { recursive: true });
  rmSync(socket, { force: true });
  const server = createServer((connection) => {
    let buffer = "";
    let handled = false;
    connection.setEncoding("utf8");
    connection.setTimeout(idleMs, () => connection.destroy());
    connection.on("error", () => {});
    connection.on("data", (chunk: string) => {
      if (handled) return;
      buffer += chunk;
      const end = buffer.indexOf("\n");
      if (end < 0) return;
      const line = buffer.slice(0, end);
      handled = true;
      connection.setTimeout(0);
      void (async () => {
        let reply: ControlReply;
        try {
          const message = controlMessage(JSON.parse(line));
          reply = "error" in message ? message : await handle(message);
        } catch (error) {
          reply = { error: error instanceof Error ? error.message : String(error) };
        }
        connection.end(`${JSON.stringify(reply)}\n`);
      })();
    });
  });
  return new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(socket, () => done(server));
  });
}

export function sendControl(
  socket: string,
  message: ControlMessage,
  timeoutMs = 15_000,
): Promise<ControlReply> {
  return new Promise((done, fail) => {
    const connection = createConnection(socket);
    let buffer = "";
    const timer = setTimeout(() => {
      connection.destroy();
      fail(new Error("mdb did not answer"));
    }, timeoutMs);
    connection.setEncoding("utf8");
    connection.on("connect", () => connection.write(`${JSON.stringify(message)}\n`));
    connection.on("data", (chunk: string) => (buffer += chunk));
    connection.on("error", (error) => {
      clearTimeout(timer);
      fail(error);
    });
    connection.on("end", () => {
      clearTimeout(timer);
      let reply: ControlReply | null = null;
      try {
        reply = controlReply(JSON.parse(buffer));
      } catch {}
      if (reply) done(reply);
      else fail(new Error("mdb sent a reply that mdb cannot read"));
    });
  });
}
