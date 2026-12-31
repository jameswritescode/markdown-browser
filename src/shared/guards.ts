import type {
  HistorySnapshot,
  PaneSnapshot,
  StartOptions,
  StdinDoc,
  TabSnapshot,
} from "./types.ts";

// Checks for a value that came as JSON from a different process or from a file. A check does not
// look at fields that it does not know: a newer mdb can add a field.

type Check<T> = (value: unknown) => value is T;

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const isString: Check<string> = (value) => typeof value === "string";
export const isNumber: Check<number> = (value) => typeof value === "number";
export const isBoolean: Check<boolean> = (value) => typeof value === "boolean";

export const orNull =
  <T>(check: Check<T>): Check<T | null> =>
  (value): value is T | null =>
    value === null || check(value);

/** For a field that an older mdb does not send. */
export const orMissing =
  <T>(check: Check<T>): Check<T | undefined> =>
  (value): value is T | undefined =>
    value === undefined || check(value);

const listOf =
  <T>(check: Check<T>): Check<T[]> =>
  (value): value is T[] =>
    Array.isArray(value) && value.every(check);

export const mapOf =
  <T>(check: Check<T>): Check<Record<string, T>> =>
  (value): value is Record<string, T> =>
    isObject(value) && Object.values(value).every(check);

function isStdinDoc(value: unknown): value is StdinDoc {
  return (
    isObject(value) &&
    isString(value.text) &&
    orNull(isString)(value.title) &&
    isString(value.base) &&
    orMissing(isNumber)(value.sentAt)
  );
}

function isHistory(value: unknown): value is HistorySnapshot {
  return isObject(value) && isString(value.path) && isNumber(value.scroll);
}

function isTab(value: unknown): value is TabSnapshot {
  return (
    isObject(value) &&
    isString(value.root) &&
    isBoolean(value.finder) &&
    listOf(isHistory)(value.history) &&
    isNumber(value.index)
  );
}

export function isPaneSnapshot(value: unknown): value is PaneSnapshot {
  return (
    isObject(value) &&
    value.version === 1 &&
    isNumber(value.active) &&
    listOf(isTab)(value.tabs) &&
    orMissing(mapOf(isStdinDoc))(value.stdin) &&
    orMissing(isNumber)(value.waiting)
  );
}

export function isStartOptions(value: unknown): value is StartOptions {
  return (
    isObject(value) &&
    isString(value.root) &&
    orNull(isString)(value.openPath) &&
    (value.background === "transparent" || value.background === "solid") &&
    orNull(isString)(value.heading) &&
    orNull(isString)(value.tab) &&
    orNull(isString)(value.waitToken) &&
    orMissing(isString)(value.paneId) &&
    orMissing(isPaneSnapshot)(value.snapshot)
  );
}
