/**
 * Calls `setUp` once for each new value. React calls an inline ref with null and then with the
 * same value on each render, so a ref that sets up a page must not set it up again then.
 */
export function oncePerValue<T>(setUp: (value: T) => void): (value: T | null) => void {
  let last: T | null = null;
  return (value) => {
    if (value === null || value === last) return;
    last = value;
    setUp(value);
  };
}
