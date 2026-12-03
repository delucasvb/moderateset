// Snitcher (github.com/mlippens/snitcher) runs Claude Code or Codex sealed in a podman container. This module asks where its
// git clone lives (or installs it), keeps it up to date (pull, then install.sh), and gets podman ready before a sealed start.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { dialog, ipcMain, safeStorage, type BrowserWindow, type MessageBoxOptions } from 'electron'
import type { Provider, Settings, SnitcherStatus } from '../shared/types'
import { IS_MAC, loginShell } from './platform'

const REPO = 'https://github.com/mlippens/snitcher.git'
/** install.sh always links the launchers here. */
const LAUNCHER = join(homedir(), '.local', 'bin', 'snitcher-claude')
const CODEX_LAUNCHER = join(homedir(), '.local', 'bin', 'snitcher-codex')
/** Hosts sealed Codex needs: its API, the ChatGPT backend (ChatGPT login) and the login refresh. */
export const CODEX_HOSTS = ['api.openai.com', 'chatgpt.com', 'auth.openai.com']
const HOUR = 3600_000
const DAY = 24 * HOUR
/** `claude setup-token` tokens last a year; renew a day early. */
const TOKEN_LIFE = 364 * DAY

export const isSnitcherRemote = (url: string) => /github\.com[:/]mlippens\/snitcher(\.git)?\/?$/.test(url.trim())
/** A daily check is due: never checked, or more than a day ago. */
export const isDue = (checkedAt: string | undefined, now: number) => !checkedAt || !(now - Date.parse(checkedAt) < DAY)
/** A token saved at `savedAt` has expired (or is about to). Unknown save time: assume it still works. */
export const tokenExpired = (savedAt: string | undefined, now: number) => !!savedAt && !(now - Date.parse(savedAt) < TOKEN_LIFE)
// eslint-disable-next-line no-control-regex -- strips terminal escape codes
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g
/** The token in the terminal output of `claude setup-token`. */
export const findToken = (out: string) => out.replace(ANSI, '').match(/sk-ant-oat\d+-[\w-]{20,}/)?.[0]

/** The Codex hosts that snitcher's allowlist (one extended regex per line, matched without case, as tinyproxy does) does not let through. */
export function missingHosts(filter: string, hosts = CODEX_HOSTS): string[] {
  const rules = filter.split('\n').flatMap((l) => {
    try {
      return l.trim() && !l.trim().startsWith('#') ? [new RegExp(l.trim(), 'i')] : []
    } catch {
      return []
    }
  })
  return hosts.filter((h) => !rules.some((r) => r.test(h)))
}

/**
 * Run a script in the user's login shell, so PATH has Homebrew's tools also when the app starts from Finder.
 * Values go in as environment variables (e.g. "$DIR"), never into the script text.
 */
export function sh(script: string, env: Record<string, string> = {}, out?: (text: string) => void): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const login = loginShell(script)
    const p = spawn(login.file, login.args, { env: { ...process.env, ...env, ...login.env }, stdio: ['ignore', 'pipe', 'pipe'] })
    let text = ''
    const on = (d: Buffer) => {
      text += d.toString()
      out?.(d.toString())
    }
    p.stdout.on('data', on)
    p.stderr.on('data', on)
    p.on('error', (e) => resolve({ code: 1, out: String(e) }))
    p.on('close', (code) => resolve({ code: code ?? 1, out: text.trim() }))
  })
}

/** What a sealed terminal needs: snitcher's launcher for its agent, a folder with bash ≥ 4.4 for PATH, and (Claude Code) the login token. */
export interface Sealed {
  launcher: string
  bashDir: string
  /** Claude Code only. Codex logs in with ~/.codex/auth.json, which the container shares. */
  oauthToken?: string
}

/** The terminal a sealed start shows in: print progress there, or run a command in it (the user can type). */
export interface Terminal {
  say: (text: string) => void
  /** Run a login-shell script in the terminal; resolves with its output when it exits, or soon after `stop(output)` is true. */
  run: (script: string, stop: (out: string) => boolean) => Promise<string>
}

const lastLine = (s: string) => s.split('\n').filter(Boolean).pop() ?? ''

/** Prints the folder of a bash ≥ 4.4: snitcher needs one, macOS ships 3.2. */
const FIND_BASH = `for b in "$(command -v bash)" /opt/homebrew/bin/bash /usr/local/bin/bash; do
  [ -x "$b" ] && "$b" -c '[ "\${BASH_VERSINFO[0]}" -gt 4 ] || { [ "\${BASH_VERSINFO[0]}" -eq 4 ] && [ "\${BASH_VERSINFO[1]}" -ge 4 ]; }' 2>/dev/null && { dirname "$b"; exit 0; }
done; exit 1`

/** Podman is installed. */
const PODMAN = `command -v podman >/dev/null || { echo "podman not found. Install it with ${IS_MAC ? 'brew install podman' : 'your package manager'}"; exit 1; }`
/** Creates and starts the default podman machine when needed (macOS only; Linux runs podman natively). */
const MACHINE = `${PODMAN}
podman machine inspect >/dev/null 2>&1 || { echo "Creating the podman machine…"; podman machine init; } || exit 1
[ "$(podman machine inspect --format '{{.State}}')" = running ] || { echo "Starting the podman machine…"; podman machine start; } || exit 1`

/** Snitcher clone at `dir`: a git repo of mlippens/snitcher with install.sh. */
async function isClone(dir: string) {
  if (!existsSync(join(dir, 'install.sh'))) return false
  const r = await sh('git -C "$DIR" remote get-url origin', { DIR: dir })
  return r.code === 0 && isSnitcherRemote(r.out)
}

export function setupSnitcher(deps: {
  settings: () => Settings
  /** Store main's snitcher fields in settings.json. */
  save: (patch: Partial<Settings>) => void
  win: () => BrowserWindow | undefined
  /** Whether a sealed session runs: install.sh replaces the scripts it runs. */
  sealedRunning: () => boolean
}) {
  let message: string | undefined
  const status = (): SnitcherStatus => {
    const s = deps.settings()
    return { dir: s.snitcherDir, checkedAt: s.snitcherCheckedAt, message, hasToken: !!token(), tokenSavedAt: s.snitcherTokenSavedAt }
  }
  function saveToken(value: string | undefined) {
    if (value && !safeStorage.isEncryptionAvailable()) throw new Error('Can’t store the token: encryption is not available')
    deps.save(value ? { snitcherToken: safeStorage.encryptString(value).toString('base64'), snitcherTokenSavedAt: new Date().toISOString() } : { snitcherToken: undefined, snitcherTokenSavedAt: undefined })
  }
  /** The login token for sealed sessions, decrypted; undefined when none is stored (or it can't be decrypted). */
  function token() {
    const enc = deps.settings().snitcherToken
    try {
      return enc ? safeStorage.decryptString(Buffer.from(enc, 'base64')) : undefined
    } catch {
      return undefined
    }
  }
  const ask = async (opts: MessageBoxOptions) => {
    const w = deps.win()
    return (w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)).response
  }

  // Updates and installs run one at a time.
  let queue = Promise.resolve()
  const enqueue = (f: () => Promise<void>) => (queue = queue.then(f).catch((e) => void (message = `Update failed: ${String(e)}`)))

  /** Run install.sh when the clone has a commit it hasn't installed yet, unless a sealed session runs. */
  async function installIfNeeded() {
    const dir = deps.settings().snitcherDir
    if (!dir) return
    const head = await sh('git -C "$DIR" rev-parse HEAD', { DIR: dir })
    if (head.code) return void (message = `Update failed: ${lastLine(head.out)}`)
    if (head.out === deps.settings().snitcherInstalled && existsSync(LAUNCHER)) return void (message ??= 'Up to date')
    // ponytail: waits for the next hourly tick once the last sealed session closes.
    if (deps.sealedRunning()) return void (message = 'Update downloaded. It installs when no sealed session runs.')
    const r = await sh('cd "$DIR" && ./install.sh', { DIR: dir })
    if (r.code) return void (message = `Install failed: ${lastLine(r.out)}`)
    deps.save({ snitcherInstalled: head.out })
    message = `Installed ${head.out.slice(0, 7)}`
  }

  /** Pull new commits (when due, or forced), then install them. */
  async function update(force: boolean) {
    const dir = deps.settings().snitcherDir
    if (!dir) return
    if (force || isDue(deps.settings().snitcherCheckedAt, Date.now())) {
      const r = await sh(`git -C "$DIR" fetch --quiet && { [ "$(git -C "$DIR" rev-list --count 'HEAD..@{u}')" = 0 ] || git -C "$DIR" pull --ff-only --quiet; }`, { DIR: dir })
      deps.save({ snitcherCheckedAt: new Date().toISOString() })
      if (r.code) return void (message = `Update failed: ${lastLine(r.out) || 'git failed'}`)
      message = undefined
    }
    await installIfNeeded()
  }

  /** Ask for the clone's folder. A folder without a clone gets one (in its "snitcher" subfolder), then it is installed. */
  async function chooseDir(): Promise<SnitcherStatus> {
    const w = deps.win()
    const opts = { title: 'Folder of snitcher’s git clone', properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] }
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return status()
    let dir = r.filePaths[0]
    if (!(await isClone(dir))) {
      const sub = join(dir, 'snitcher')
      if (existsSync(sub) && !(await isClone(sub))) {
        message = `${sub} exists but is not a snitcher clone`
        return status()
      }
      if (!existsSync(sub)) {
        const ok = await ask({ type: 'question', buttons: ['Clone', 'Cancel'], defaultId: 0, cancelId: 1, message: `Clone snitcher into ${sub}?`, detail: `There is no snitcher clone in ${dir}. Moderateset clones ${REPO} there.` })
        if (ok !== 0) return status()
        const c = await sh('git clone --quiet "$REPO" "$DIR"', { REPO, DIR: sub })
        if (c.code) {
          message = `Clone failed: ${lastLine(c.out)}`
          return status()
        }
      }
      dir = sub
    }
    deps.save({ snitcherDir: dir, snitcherInstalled: undefined }) // unknown which commit is installed: install once
    message = undefined
    await enqueue(installIfNeeded)
    return status()
  }

  /** Asked once, at the first sealed start: where the clone is (or where to install snitcher). */
  async function askDir() {
    const installed = existsSync(LAUNCHER)
    const r = await ask({
      type: 'question',
      buttons: ['Choose Folder…', installed ? 'Skip' : 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      message: installed ? 'Where is snitcher’s git clone?' : 'Install snitcher?',
      detail: installed
        ? 'Moderateset keeps snitcher up to date: once a day it pulls the clone and runs install.sh. Skip to update it yourself (you can set the folder later in Settings).'
        : `Sealed sessions run Claude Code or Codex in a podman container with snitcher. Choose a folder for its git clone (${REPO}); install.sh then installs it in ~/.local.`,
    })
    if (r === 0) await chooseDir()
    else if (installed) deps.save({ snitcherDir: null })
  }

  /** Guide the user to a new token: run `claude setup-token` in the tab and keep the token it prints. */
  async function newToken(term: Terminal) {
    const expired = !!deps.settings().snitcherToken
    const r = await ask({
      type: 'question',
      buttons: ['Get Token', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      message: expired ? 'The login token for sealed sessions has expired' : 'Sealed sessions need a login token',
      detail:
        'The container can’t use your Mac’s login (it’s in the Keychain), so it logs in with a long-lived token. Moderateset runs `claude setup-token` in this tab: log in in your browser, and Moderateset keeps the token, encrypted with the Keychain. It lasts a year.',
    })
    if (r !== 0) throw new Error('Sealed sessions need a login token. Start the session again to get one, or paste a token from `claude setup-token` in Settings › Snitcher.')
    term.say('Running claude setup-token. Log in in your browser.\n\n')
    const t = findToken(await term.run('exec claude setup-token', (out) => !!findToken(out)))
    if (!t) throw new Error('`claude setup-token` gave no token. Start the session again, or paste a token in Settings › Snitcher.')
    saveToken(t)
    term.say('\r\nToken saved.\n')
    return t
  }

  /** Sealed Codex: snitcher with snitcher-codex, Codex's login in a file the container can read, and its hosts on the allowlist. */
  async function codexReady() {
    if (!existsSync(CODEX_LAUNCHER)) throw new Error('This snitcher can’t run Codex (no ~/.local/bin/snitcher-codex). Update snitcher in Settings › Snitcher.')
    const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex')
    if (!existsSync(join(codexHome, 'auth.json')))
      throw new Error(`Sealed Codex logs in with ${join(codexHome, 'auth.json')}, and there is none. Codex keeps its login in the Keychain or is not logged in: set cli_auth_credentials_store = "file" in its config.toml, and log in with \`codex login\`.`)
    const filterFile = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'snitcher', 'tinyproxy-filter')
    const missing = missingHosts(await readFile(filterFile, 'utf8').catch(() => ''))
    if (missing.length)
      throw new Error(`Snitcher's allowlist (${filterFile}) blocks ${missing.join(', ')}, which Codex needs. Add these lines to it:\n${missing.map((h) => `^${h.replaceAll('.', '\\.')}$`).join('\n')}`)
  }

  async function prepare(term: Terminal, provider: Provider): Promise<Sealed> {
    const { say } = term
    await queue // never start while install.sh replaces the scripts
    if (deps.settings().snitcherDir === undefined) await askDir()
    if (!existsSync(LAUNCHER)) throw new Error(`Snitcher is not installed${message ? ` (${message})` : ''}. Set it up in Settings › Snitcher.`)
    let oauthToken: string | undefined
    if (provider === 'codex') await codexReady()
    else if (IS_MAC) {
      // The Mac's own login lives in the Keychain, out of the container's reach; copying it would log the Mac out
      // (refresh tokens work only once). A long-lived token logs the container in instead.
      // Linux keeps the login in a file, which the container uses, so it needs no token.
      const current = tokenExpired(deps.settings().snitcherTokenSavedAt, Date.now()) ? undefined : token()
      oauthToken = current ?? (await newToken(term))
    }
    const bash = await sh(FIND_BASH)
    if (bash.code) throw new Error(`Snitcher needs bash 4.4 or newer${IS_MAC ? ' (macOS has 3.2). Install it with: brew install bash' : ' on PATH'}${bash.out ? `: ${bash.out}` : ''}`)
    say(IS_MAC ? 'Checking the podman machine…\n' : 'Checking podman…\n')
    if ((await sh(IS_MAC ? MACHINE : PODMAN, {}, say)).code) throw new Error(IS_MAC ? 'The podman machine is not ready (see above).' : 'Podman is not ready (see above).')
    return { launcher: provider === 'codex' ? CODEX_LAUNCHER : LAUNCHER, bashDir: lastLine(bash.out), oauthToken }
  }
  // ponytail: tabs of one agent that start together share one check; only the first tab shows its progress.
  const preparing = new Map<Provider, Promise<Sealed>>()
  /** Get everything ready for a sealed start of `provider`; rejects with what to fix. */
  const ready = (term: Terminal, provider: Provider) => {
    let p = preparing.get(provider)
    if (!p) {
      p = prepare(term, provider).finally(() => preparing.delete(provider))
      preparing.set(provider, p)
    }
    return p
  }

  ipcMain.handle('snitcher:status', status)
  ipcMain.handle('snitcher:chooseDir', chooseDir)
  ipcMain.handle('snitcher:setToken', (_e, t: unknown) => {
    const value = typeof t === 'string' ? t.trim() : ''
    if (value && !/^\S{20,4000}$/.test(value)) {
      message = 'That doesn’t look like a token: paste the line `claude setup-token` printed'
      return status()
    }
    try {
      saveToken(value || undefined)
      message = undefined
    } catch (e) {
      message = e instanceof Error ? e.message : String(e)
    }
    return status()
  })
  ipcMain.handle('snitcher:check', async () => {
    await enqueue(() => update(true))
    return status()
  })
  void enqueue(() => update(false)) // at launch
  setInterval(() => void enqueue(() => update(false)), HOUR)

  return { ready }
}
