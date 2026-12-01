// Prototype mode (`npm run proto`): a fake API with dummy sessions and fake terminals.
// It never reads Claude Code's history, never starts a process, and never writes a file.
// Only the menu shortcuts still come from the real main process.
import type { Api, Session, Settings } from '../shared/types'

const HOME = '/Users/demo'
const now = Date.now()
const ago = (min: number) => new Date(now - min * 60_000).toISOString()

function fake(id: string, p: Partial<Session>): Session {
  return {
    id, name: '', description: '', status: 'Parked', pinned: false, notes: '', links: [],
    cwd: `${HOME}/repos/acme`, firstPrompt: '', createdAt: ago(600), lastActiveAt: ago(30), messageCount: 12,
    historyMissing: false, cwdExists: true, ...p,
  }
}

const sessions: Session[] = [
  fake('demo-0001', { name: 'Container install tests', aiTitle: 'Add container install tests', status: 'In Progress', pinned: true, order: 0, gitBranch: 'ABC-101-container-install-tests', firstPrompt: 'Write the container install tests for ABC-101', description: 'Test cases TC-1001 and TC-1002', messageCount: 84, lastActiveAt: ago(5) }),
  fake('demo-0002', { name: 'Document ApiClient', status: 'In Progress', order: 1, gitBranch: 'ABC-102-document-api-client', firstPrompt: 'Document the predefined contract on ApiClient', messageCount: 40, lastActiveAt: ago(50) }),
  fake('demo-0003', { aiTitle: 'Pin builder image', order: 2, gitBranch: 'fix/ABC-103-pin-image', firstPrompt: 'Pin the builder image in CI', messageCount: 18, lastActiveAt: ago(300) }),
  fake('demo-0004', { name: 'Retro prep', order: 3, cwd: `${HOME}/notes`, firstPrompt: 'Help me prepare the sprint retro', messageCount: 9, lastActiveAt: ago(1500) }),
  fake('demo-0005', { name: 'Dependency CVE fix', status: 'Done', order: 4, gitBranch: 'ABC-104-cve', firstPrompt: 'Fix the CVE of dependency alert 4211', messageCount: 22, lastActiveAt: ago(4000) }),
]

let settings: Settings = {
  historyDir: `${HOME}/.claude/projects`, metaFile: `${HOME}/Library/Application Support/Moderateset/sessions.json`,
  terminalFont: 'IBM Plex Mono', terminalFontSize: 13, hideDone: false, askDoneOnClose: false,
  quickStarts: [{ id: 'q1', name: 'Review MR', prompt: '/review-mr {{MR link}}', folder: `${HOME}/repos/acme`, sealed: true }],
  openTabs: [], sealedByDefault: true, snitcherDir: null,
}

// Fake terminals: Claude tabs show a canned Claude Code screen, shells a prompt. Typing echoes.
type DataCb = (id: string, data: string) => void
const dataCbs = new Set<DataCb>()
const emit = (id: string, data: string) => dataCbs.forEach((cb) => cb(id, data))
const isShell = (id: string) => id.includes(':shell:')
const PROMPT_CLAUDE = '\r\n\x1b[2m────────────────────────────────────────\x1b[0m\r\n> '
const PROMPT_SHELL = '\r\n\x1b[32mdemo\x1b[0m ~/repos/acme % '

function banner(id: string): string {
  const s = sessions.find((x) => x.id === id)
  return (
    `\x1b[38;5;173m✻\x1b[0m Claude Code \x1b[2m(prototype, not a real session)\x1b[0m\r\n\r\n` +
    `\x1b[2m> ${s?.firstPrompt || 'New session'}\x1b[0m\r\n\r\n` +
    `\x1b[38;5;173m●\x1b[0m I made the changes and the tests pass. Next step: review the branch.\r\n` +
    PROMPT_CLAUDE
  )
}

export function protoApi(real: Api): Api {
  return {
    home: HOME,
    shellName: 'zsh',
    listSessions: async () => sessions.map((s) => ({ ...s })),
    onSessions: () => () => {},
    updateMeta: async (id, patch) => {
      const s = sessions.find((x) => x.id === id)
      if (s) Object.assign(s, patch)
    },
    reorder: async (ids) => ids.forEach((id, i) => {
      const s = sessions.find((x) => x.id === id)
      if (s) s.order = i
    }),
    newSession: async (cwd, prompt) => {
      const id = `demo-${crypto.randomUUID().slice(0, 8)}`
      sessions.unshift(fake(id, { cwd, firstPrompt: prompt, isNew: !prompt, status: 'In Progress', order: -1, createdAt: new Date().toISOString(), lastActiveAt: new Date().toISOString(), messageCount: 0 }))
      return id
    },
    listDirs: async () => [],
    transcript: async () => [],
    openFolder: async () => {},
    copyResume: async (id) => `cd '${HOME}/repos/acme' && claude --resume ${id}`,
    getSettings: async () => ({ ...settings }),
    saveOpenTabs: () => {},
    setSettings: async (patch) => (settings = { ...settings, ...patch }),
    pickFolder: async () => undefined,
    snitcher: {
      status: async () => ({ dir: null, hasToken: false, message: 'Prototype: snitcher is not used' }),
      chooseDir: async () => ({ dir: null, hasToken: false }),
      checkNow: async () => ({ dir: null, hasToken: false, message: 'Prototype: no check' }),
      setToken: async () => ({ dir: null, hasToken: false }),
    },
    // Menu shortcuts come from the real main process; these only listen, they start nothing.
    onCommand: real.onCommand,
    onQuickStart: real.onQuickStart,
    onFullscreen: real.onFullscreen,
    onSessionAction: () => () => {},
    showQuickStartMenu: () => {},
    slashCommands: async () => [],
    askMarkDone: async () => ({ choice: 'keep', dontAskAgain: false }),
    readClipboard: async () => '',
    writeClipboard: () => {},
    showTerminalMenu: () => {},
    showSessionMenu: () => {},
    showTabMenu: () => {},
    pty: {
      open: async (id) => {
        setTimeout(() => emit(id, isShell(id) ? 'Prototype shell: nothing runs.' + PROMPT_SHELL : banner(id)), 50)
        return true
      },
      write: (id, data) => {
        for (const ch of data) {
          if (ch === '\r') emit(id, isShell(id) ? PROMPT_SHELL : '\r\n\x1b[38;5;173m●\x1b[0m \x1b[2m(prototype) Claude would answer here.\x1b[0m' + PROMPT_CLAUDE)
          else if (ch === '\x7f') emit(id, '\b \b')
          else if (ch >= ' ') emit(id, ch)
        }
      },
      resize: () => {},
      close: () => {},
      onData: (cb) => {
        dataCbs.add(cb)
        return () => void dataCbs.delete(cb)
      },
      onExit: () => () => {},
    },
  }
}
