/**
 * False on a Linux machine with no display, such as a server. There, Electron sees one display
 * that is not real, with a scale of 1, and `shell.openExternal` opens nothing and gives no error.
 */
export function hasDisplay(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform,
): boolean {
  return platform !== "linux" || Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
}
