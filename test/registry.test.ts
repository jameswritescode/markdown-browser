import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { openRequest, sendControl, serveControl } from "../src/core/control.ts";
import { instancesDir } from "../src/core/pane-paths.ts";
import {
  listInstances,
  paneIdOf,
  readRecords,
  registerInstance,
  removeRecord,
  sweepInstances,
  sweepRecords,
} from "../src/core/registry.ts";

let state: string;
let env: NodeJS.ProcessEnv;
beforeEach(() => {
  state = mkdtempSync(join(tmpdir(), "mdb-registry-"));
  env = { XDG_STATE_HOME: state };
});
afterEach(() => rmSync(state, { recursive: true, force: true }));

test("instances live under XDG_STATE_HOME, or ~/.local/state", () => {
  expect(instancesDir(env)).toBe(join(state, "mdb", "instances"));
  expect(instancesDir({ HOME: "/h" })).toMatch(/\.local\/state\/mdb\/instances$/);
});

test("one process can register many panes, each with its own record and socket", () => {
  const one = registerInstance({ tab: "w:1", token: null, id: `${process.pid}-1` }, env);
  const two = registerInstance({ tab: "w:2", token: "t", id: `${process.pid}-2` }, env);
  expect([one.socket, two.socket]).toEqual([
    join(instancesDir(env), `${process.pid}-1.sock`),
    join(instancesDir(env), `${process.pid}-2.sock`),
  ]);
  expect(
    listInstances(env)
      .map((found) => [found.pid, found.tab])
      .sort(),
  ).toEqual([
    [process.pid, "w:1"],
    [process.pid, "w:2"],
  ]);
  one.withdraw();
  expect(listInstances(env).map((found) => found.tab)).toEqual(["w:2"]);
  two.withdraw();
});

test("a registered instance is listed until it is withdrawn", () => {
  const record = registerInstance({ tab: "w:1", token: "t0k" }, env);
  expect(record.socket).toBe(join(instancesDir(env), `${process.pid}.sock`));
  expect(listInstances(env)).toEqual([
    {
      pid: process.pid,
      paneId: String(process.pid),
      socket: record.socket,
      tab: "w:1",
      token: "t0k",
      protocol: 2,
      startedAt: expect.any(Number),
    },
  ]);
  record.withdraw();
  expect(listInstances(env)).toEqual([]);
});

test("a record names its pane, and the socket names the pane of a record of an older mdb", () => {
  const record = registerInstance({ tab: null, token: null, id: "77" }, env);
  expect(listInstances(env).map(paneIdOf)).toEqual(["77"]);
  record.withdraw();
  expect(paneIdOf({ socket: "/s/12.sock" })).toBe("12");
  expect(paneIdOf({ paneId: "9", socket: "/s/12.sock" })).toBe("9");
  expect(paneIdOf({ socket: "/s/12.queue.sock" })).toBeNull();
  expect(paneIdOf({ socket: "x" })).toBeNull();
});

test("a record has the terminal device of its pane when the pane gives one", () => {
  const record = registerInstance({ tab: "w:1", token: null, tty: "/dev/ttys004" }, env);
  expect(listInstances(env).map((found) => found.tty)).toEqual(["/dev/ttys004"]);
  record.withdraw();
});

test("records of dead processes and unreadable records are not listed, and a sweep removes them", () => {
  const live = registerInstance({ tab: null, token: null }, env);
  const dir = instancesDir(env);
  const dead = join(dir, "999999.json");
  writeFileSync(dead, JSON.stringify({ pid: 999999, socket: "x", tab: "w:1", startedAt: 1 }));
  writeFileSync(join(dir, "bad.json"), "{");
  // A list removes nothing: many mdb commands list the panes many times each second.
  expect(listInstances(env).map((r) => r.pid)).toEqual([process.pid]);
  expect(existsSync(dead)).toBe(true);
  expect(existsSync(join(dir, "bad.json"))).toBe(true);
  sweepInstances(env);
  expect(existsSync(dead)).toBe(false);
  expect(existsSync(join(dir, "bad.json"))).toBe(false);
  expect(listInstances(env)).toEqual([expect.objectContaining({ socket: live.socket })]);
});

test("a record of an older or a newer mdb is listed, and a record that is not one is not", () => {
  const dir = instancesDir(env);
  mkdirSync(dir, { recursive: true });
  const record = { pid: process.pid, socket: "/s/1.sock", tab: null, token: null, startedAt: 2 };
  writeFileSync(join(dir, "old.json"), JSON.stringify(record));
  writeFileSync(
    join(dir, "new.json"),
    JSON.stringify({ ...record, tty: "/dev/ttys001", protocol: 9, startedAt: 3, later: true }),
  );
  // These name a live process, so they stay: a different mdb can read them.
  writeFileSync(join(dir, "no-socket.json"), JSON.stringify({ ...record, socket: undefined }));
  writeFileSync(join(dir, "bad-tab.json"), JSON.stringify({ ...record, tab: 7 }));
  writeFileSync(join(dir, "list.json"), JSON.stringify([record]));
  expect(listInstances(env)).toEqual([
    { ...record, tty: "/dev/ttys001", protocol: 9, startedAt: 3, later: true },
    record,
  ]);
  sweepInstances(env);
  expect(existsSync(join(dir, "old.json"))).toBe(true);
  expect(existsSync(join(dir, "no-socket.json"))).toBe(true);
  expect(existsSync(join(dir, "bad-tab.json"))).toBe(true);
  // This one names no process.
  expect(existsSync(join(dir, "list.json"))).toBe(false);
});

test("a kind of record is read by its name, and a sweep removes the records of dead processes", () => {
  const dir = instancesDir(env);
  registerInstance({ tab: null, token: null }, env);
  writeFileSync(join(dir, `${process.pid}.waiting`), JSON.stringify({ pid: process.pid }));
  writeFileSync(join(dir, "999999.waiting"), JSON.stringify({ pid: 999999 }));
  writeFileSync(join(dir, "bad.waiting"), "{");
  const removed: unknown[] = [];
  const hasPid = (value: unknown): value is { pid: number } =>
    typeof (value as { pid?: unknown } | null)?.pid === "number";
  expect(readRecords(env, "waiting", hasPid)).toEqual([{ pid: process.pid }]);
  expect(existsSync(join(dir, "999999.waiting"))).toBe(true);
  sweepRecords(env, "waiting", hasPid, (info) => removed.push(info));
  expect(removed).toHaveLength(2);
  expect(removed).toContainEqual({ pid: 999999 });
  expect(removed).toContainEqual(null);
  expect(existsSync(join(dir, "999999.waiting"))).toBe(false);
  expect(existsSync(join(dir, "bad.waiting"))).toBe(false);
  expect(existsSync(join(dir, `${process.pid}.waiting`))).toBe(true);
  expect(listInstances(env).map((r) => r.pid)).toEqual([process.pid]);
});

test("a control message reaches the handler and its reply comes back", async () => {
  const socket = join(state, "c.sock");
  const server = await serveControl(socket, async (message) => ({ ok: true, echo: message }));
  const message = { cmd: "open", path: "/a.md", root: "/", heading: null, mode: "tab" } as const;
  expect(await sendControl(socket, message)).toEqual({ ok: true, echo: message });
  server.close();
});

test("a handler error comes back as an error reply", async () => {
  const socket = join(state, "c.sock");
  const server = await serveControl(socket, async () => {
    throw new Error("boom");
  });
  expect(
    await sendControl(socket, {
      cmd: "open",
      path: "/a.md",
      root: "/",
      heading: null,
      mode: "tab",
    }),
  ).toEqual({
    error: "boom",
  });
  server.close();
});

test("sending to a missing socket rejects", async () => {
  await expect(
    sendControl(join(state, "none.sock"), {
      cmd: "open",
      path: "/a.md",
      root: "/",
      heading: null,
      mode: "tab",
    }),
  ).rejects.toThrow();
});

test("serving creates the socket's folder when it is missing", async () => {
  const socket = join(instancesDir(env), "c.sock");
  const server = await serveControl(socket, async () => ({ ok: true }));
  expect(
    await sendControl(socket, {
      cmd: "open",
      path: "/a.md",
      root: "/",
      heading: null,
      mode: "tab",
    }),
  ).toEqual({
    ok: true,
  });
  server.close();
});

test("serving replaces a stale socket file", async () => {
  const socket = join(state, "c.sock");
  writeFileSync(socket, "");
  const server = await serveControl(socket, async () => ({ ok: true }));
  expect(
    await sendControl(socket, {
      cmd: "open",
      path: "/a.md",
      root: "/",
      heading: null,
      mode: "tab",
    }),
  ).toEqual({
    ok: true,
  });
  server.close();
});

test("a connection that sends no full message is closed", async () => {
  const socket = join(state, "c.sock");
  const server = await serveControl(socket, async () => ({ ok: true }), 100);
  const { createConnection } = await import("node:net");
  const closed = await new Promise<boolean>((done) => {
    const connection = createConnection(socket, () => connection.write("{"));
    connection.on("close", () => done(true));
    setTimeout(() => done(false), 1000);
  });
  expect(closed).toBe(true);
  server.close();
});

test("only the first message on a connection is handled", async () => {
  const socket = join(state, "c.sock");
  let calls = 0;
  const server = await serveControl(socket, async () => ({ ok: true, calls: ++calls }));
  const { createConnection } = await import("node:net");
  const reply = await new Promise<string>((done) => {
    let text = "";
    const connection = createConnection(socket, () => {
      const line = JSON.stringify({
        cmd: "open",
        path: "/a.md",
        root: "/",
        heading: null,
        mode: "tab",
      });
      connection.write(`${line}\n${line}\n`);
    });
    connection.on("data", (chunk) => (text += chunk));
    connection.on("end", () => done(text));
  });
  expect(reply).toBe('{"ok":true,"calls":1}\n');
  expect(calls).toBe(1);
  server.close();
});

test("a message that is not a control message gets an error, and the handler does not get it", async () => {
  const socket = join(state, "c.sock");
  let calls = 0;
  const server = await serveControl(socket, async () => {
    calls++;
    return { ok: true };
  });
  const { createConnection } = await import("node:net");
  const answer = (line: string) =>
    new Promise<unknown>((done) => {
      let text = "";
      const connection = createConnection(socket, () => connection.write(`${line}\n`));
      connection.on("data", (chunk) => (text += chunk));
      connection.on("end", () => done(JSON.parse(text)));
    });
  expect(await answer('{"cmd":"close"}')).toEqual({ error: "unknown command close" });
  expect(await answer('{"cmd":"open","path":7,"heading":null}')).toEqual({
    error: "mdb got a message that it cannot read",
  });
  expect(await answer("7")).toEqual({ error: "mdb got a message that it cannot read" });
  expect(await answer("{")).toEqual({ error: expect.any(String) });
  expect(calls).toBe(0);
  // A newer mdb can add a field.
  expect(await answer('{"cmd":"open","path":"/a.md","heading":null,"later":1}')).toEqual({
    ok: true,
  });
  expect(calls).toBe(1);
  server.close();
});

test("a reply that is not a reply rejects", async () => {
  const socket = join(state, "c.sock");
  const { createServer } = await import("node:net");
  let reply = "";
  const server = createServer((connection) => {
    connection.on("data", () => connection.end(`${reply}\n`));
  });
  await new Promise<void>((done) => server.listen(socket, done));
  const message = { cmd: "open", path: "/a.md", root: "/", heading: null, mode: "tab" } as const;
  for (reply of ["{", "[]", '{"ok":false}', '{"error":7}'])
    await expect(sendControl(socket, message)).rejects.toThrow(
      "mdb sent a reply that mdb cannot read",
    );
  reply = '{"ok":true,"heading":null,"result":"tab","later":1}';
  expect(await sendControl(socket, message)).toEqual({
    ok: true,
    heading: null,
    result: "tab",
    later: 1,
  });
  server.close();
});

test("an open message from an older mdb gets the file's folder and a new tab", () => {
  expect(openRequest({ cmd: "open", path: "/d/a.md", heading: null })).toEqual({
    path: "/d/a.md",
    root: "/d",
    heading: null,
    mode: "tab",
  });
  expect(
    openRequest({ cmd: "open", path: "/d/a.md", root: "/r", heading: "x", mode: "replace" }),
  ).toEqual({ path: "/d/a.md", root: "/r", heading: "x", mode: "replace" });
  expect(
    openRequest({ cmd: "open", path: "/d/a.md", heading: null, mode: "sideways" as "tab" }).mode,
  ).toBe("tab");
});

test("a record that a new process wrote after the read is not removed", () => {
  const dir = instancesDir(env);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "7.json");
  const dead = spawnSync("true").pid!;
  const seen = { pid: dead, socket: join(dir, "7.sock"), tab: null, token: null, startedAt: 1 };
  // A new daemon showed the pane again, with the same id, after the reader read the dead record.
  writeFileSync(file, JSON.stringify({ ...seen, pid: process.pid }));
  expect(removeRecord(file, seen)).toBe(false);
  expect(JSON.parse(readFileSync(file, "utf8")).pid).toBe(process.pid);
  writeFileSync(file, JSON.stringify(seen));
  expect(removeRecord(file, seen)).toBe(true);
  expect(existsSync(file)).toBe(false);
});

test("the socket of a dead record is removed only if it is older than the record", () => {
  const dir = instancesDir(env);
  mkdirSync(dir, { recursive: true });
  const dead = spawnSync("true").pid!;
  const startedAt = Date.now() - 60_000;
  for (const id of ["old", "new"]) {
    const socket = join(dir, `${id}.sock`);
    writeFileSync(
      join(dir, `${id}.json`),
      JSON.stringify({ pid: dead, socket, tab: null, token: null, startedAt }),
    );
    writeFileSync(socket, "");
  }
  const before = new Date(startedAt - 1000);
  utimesSync(join(dir, "old.sock"), before, before);
  expect(listInstances(env)).toEqual([]);
  expect(existsSync(join(dir, "old.sock"))).toBe(true);
  sweepInstances(env);
  expect(existsSync(join(dir, "old.json"))).toBe(false);
  expect(existsSync(join(dir, "new.json"))).toBe(false);
  expect(existsSync(join(dir, "old.sock"))).toBe(false);
  // A new daemon listens on this socket now.
  expect(existsSync(join(dir, "new.sock"))).toBe(true);
});

test("an unreadable record is kept if it names a live process by the time it is removed", () => {
  const dir = instancesDir(env);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "8.waiting");
  // The reader found the file empty, while its process wrote it.
  writeFileSync(file, JSON.stringify({ pid: process.pid }));
  expect(removeRecord(file, null)).toBe(false);
  expect(existsSync(file)).toBe(true);
  writeFileSync(file, "");
  expect(removeRecord(file, null)).toBe(true);
});

test("a sweep keeps the record of a pane that came back in a new daemon", () => {
  const dir = instancesDir(env);
  mkdirSync(dir, { recursive: true });
  const dead = spawnSync("true").pid!;
  const socket = join(dir, "7.sock");
  const record = { pid: dead, socket, tab: null, token: null, startedAt: Date.now() - 60_000 };
  // The daemon of the pane stopped, and a new daemon shows the pane, with the same id.
  writeFileSync(join(dir, "6.json"), JSON.stringify({ ...record, socket: join(dir, "6.sock") }));
  writeFileSync(join(dir, "7.json"), JSON.stringify({ ...record, pid: process.pid }));
  writeFileSync(socket, "");
  sweepInstances(env);
  expect(existsSync(join(dir, "6.json"))).toBe(false);
  expect(listInstances(env).map(paneIdOf)).toEqual(["7"]);
  expect(existsSync(socket)).toBe(true);
});
