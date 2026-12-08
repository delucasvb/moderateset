import { userInfo } from 'node:os'

export const IS_MAC = process.platform === 'darwin'
/** The user's shell; apps started from a desktop launcher may have no $SHELL. */
export const USER_SHELL = process.env.SHELL || userInfo().shell || '/bin/zsh'

/** Linux form of a macOS accelerator: ⌘ becomes Ctrl+Shift, as in Linux terminals, so plain Ctrl keys still reach the shell. */
export const linuxAccelerator = (mac: string) => mac.replace(/Cmd\+(Shift\+)?/, 'Ctrl+Shift+')

/** Accelerator for this platform; `linux` overrides the derived one where it would clash. */
export const key = (mac: string, linux = linuxAccelerator(mac)) => (IS_MAC ? mac : linux)

/**
 * Run a POSIX sh script with the PATH of the user's login shell. The login shell only hands it to /bin/sh, so its own syntax
 * (fish, …) doesn't matter. The script goes in through the environment, never into the command line.
 */
export const loginShell = (script: string, interactive = false) => ({
  file: USER_SHELL,
  args: ['-l', ...(interactive ? ['-i'] : []), '-c', 'exec /bin/sh -c "$MODERATESET_SCRIPT"'],
  env: { MODERATESET_SCRIPT: `unset MODERATESET_SCRIPT; ${script}` },
})
