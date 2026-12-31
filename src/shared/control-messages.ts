import { isBoolean, isNumber, isObject, isString, orMissing, orNull } from "./guards.ts";
import type { OpenMode, OpenOutcome, StdinContent } from "./remote.ts";

/**
 * What a CLI sends to the control socket of a pane, or to the queue of a pane that waits: one
 * line of JSON.
 */
export interface OpenMessage {
  cmd: "open";
  /** A file, a stdin key (with `content`), or null for the file list of `root`. */
  path: string | null;
  heading: string | null;
  // An mdb from before tabs sends neither.
  root?: string;
  mode?: OpenMode;
  content?: StdinContent;
  /** The wait token of the mdb that this CLI started, for its first document. */
  token?: string;
}

export type ControlMessage = OpenMessage;

/** `queued`: a pane that waits for the terminal keeps the document, and opens it when it starts. */
export type ControlResult = OpenOutcome | "queued";

/** The answer to a control message: one line of JSON. */
export type ControlReply = { error: string } | ControlOk;

/** An mdb from before tabs gives no `result`. */
export interface ControlOk {
  ok: true;
  /** False when the heading of the message matched nothing. */
  heading?: boolean | null;
  result?: ControlResult;
}

const isMode = (value: unknown): value is OpenMode => value === "tab" || value === "replace";
const isResult = (value: unknown): value is ControlResult =>
  value === "tab" ||
  value === "switched" ||
  value === "replaced" ||
  value === "updated" ||
  value === "queued";

function isContent(value: unknown): value is StdinContent {
  return (
    isObject(value) &&
    isString(value.key) &&
    isString(value.text) &&
    orNull(isString)(value.title) &&
    orMissing(isNumber)(value.sentAt)
  );
}

function isOpenMessage(value: unknown): value is OpenMessage {
  return (
    isObject(value) &&
    value.cmd === "open" &&
    orNull(isString)(value.path) &&
    orNull(isString)(value.heading) &&
    orMissing(isString)(value.root) &&
    orMissing(isMode)(value.mode) &&
    orMissing(isContent)(value.content) &&
    orMissing(isString)(value.token)
  );
}

/**
 * The control message in a value from the socket, or the error to send back. A mode or a result
 * that this mdb does not know is taken out, and mdb then does what it does with none.
 */
export function controlMessage(value: unknown): ControlMessage | { error: string } {
  if (isObject(value) && value.cmd !== "open")
    return { error: `unknown command ${String(value.cmd)}` };
  const known =
    isObject(value) && isString(value.mode) && !isMode(value.mode)
      ? { ...value, mode: undefined }
      : value;
  return isOpenMessage(known) ? known : { error: "mdb got a message that it cannot read" };
}

function isReply(value: unknown): value is ControlReply {
  if (!isObject(value)) return false;
  if ("error" in value) return isString(value.error);
  return (
    value.ok === true &&
    orMissing(orNull(isBoolean))(value.heading) &&
    orMissing(isResult)(value.result)
  );
}

/** The reply in a value from the socket. Null when it is not a reply. */
export function controlReply(value: unknown): ControlReply | null {
  const known =
    isObject(value) && isString(value.result) && !isResult(value.result)
      ? { ...value, result: undefined }
      : value;
  return isReply(known) ? known : null;
}
