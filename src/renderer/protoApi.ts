// Prototype mode (`npm run proto`): a fake API with dummy sessions, fake terminals and a dummy review.
// It never reads Claude Code's history, never starts a process, and never writes a file.
// Only the menu shortcuts still come from the real main process.
import { cleanSetup } from '../shared/review'
import { sessionId, type Api, type Review, type ReviewComment, type ReviewState, type ReviewView, type Session, type Settings } from '../shared/types'

const HOME = '/Users/demo'
const now = Date.now()
const ago = (min: number) => new Date(now - min * 60_000).toISOString()

function fake(id: string, p: Partial<Session>): Session {
  return {
    id, provider: 'claude', name: '', description: '', status: 'Parked', pinned: false, notes: '', links: [],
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
  historyDir: `${HOME}/.claude/projects`, codexHistoryDir: `${HOME}/.codex/sessions`, codexCommand: 'codex', defaultProvider: 'claude', metaFile: `${HOME}/Library/Application Support/Moderateset/sessions.json`,
  terminalFont: 'IBM Plex Mono', terminalFontSize: 13, hideDone: false, askDoneOnClose: false,
  quickStarts: [{ id: 'q1', name: 'Review MR', prompt: '/review-mr {{MR link}}', folder: `${HOME}/repos/acme`, sealed: true }],
  openTabs: [], sealedByDefault: true, snitcherDir: null,
}

// ---- Dummy review: one per session under review, with fake rounds ----

const CONFTEST = 'tests/container_install/conftest.py'
const TEST = 'tests/container_install/test_install.py'
const HEADS = ['4f6f28bd', 'a91c3e27', 'c07d5b19', 'e33f9a04', '5b2d7c48']

function firstReview(): Review {
  return {
    sha: HEADS[0], round: 1, results: {},
    sources: {
      [CONFTEST]: 'import subprocess\nfrom pathlib import Path\n\nimport pytest\n\nIMAGES = ["triton", "agent", "gateway"]\n\n\n@pytest.fixture(scope="session")\ndef image_dir():\n    out = Path(subprocess.check_output(["mktemp", "-d"], text=True).strip())\n    for name in IMAGES:\n        subprocess.run(\n            f"dpkg-deb --fsys-tarfile {name}.deb | tar -x -C {out}",\n            shell=True,\n            check=True,\n        )\n    return out\n\n\ndef run(cmd):\n    return subprocess.run(cmd, shell=True, capture_output=True, text=True)\n',
      [TEST]: 'from conftest import run\n\n\ndef test_service_starts(image_dir):\n    result = run("systemctl start indurion-agent")\n    assert result.returncode == 0\n\n\ndef test_gpu_visible(image_dir):\n    out = run("nvidia-smi --query-compute-apps=name --format=csv").stdout\n    assert "tritonserver" in out\n',
    },
    added: { [CONFTEST]: [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21, 22], [TEST]: [8, 9, 10, 11] },
    highlighted: {},
    comments: [
      { id: 'c1', axes: ['correctness'], sev: 'Medium', title: 'Image archives extract into a possible tmpfs /tmp', file: CONFTEST, line: 11,
        evidence: 'mktemp -d uses /tmp. The unpacked archives are about 6.5 GiB. Debian 13 can mount /tmp as a tmpfs of 50% of RAM.', fix: 'Use mktemp -d -p /var/tmp.',
        body: 'The image archives extract into `/tmp` (about 6.5 GiB). On Debian 13, `/tmp` can be a tmpfs of half the RAM. Use `mktemp -d -p /var/tmp`.' },
      { id: 'c2', axes: ['correctness', 'standards'], sev: 'Low', title: 'Shell pipe hides dpkg-deb failures', file: CONFTEST, line: 14,
        evidence: 'Correctness: without pipefail, only the exit code of tar counts.\nStandards: shell=True with an f-string, where the repo uses argument lists.', fix: 'Run dpkg-deb and tar as two piped subprocess calls, without a shell.',
        body: 'If `dpkg-deb` fails, `tar` can still exit with 0, so the fixture does not see the failure. Also, the repo uses argument lists, not `shell=True`. Run `dpkg-deb` and `tar` as two piped `subprocess` calls without a shell. This fixes both.' },
      { id: 's1', axes: ['standards'], sev: 'Low', title: 'Duplicated nvidia-smi parse', file: TEST, line: 10,
        evidence: 'Same call and parse as tests/lifecycle/test_services.py:163-171.', fix: 'Extract one helper into tests/lifecycle/utils.py.',
        body: 'This `nvidia-smi` call and parse is also in `tests/lifecycle/test_services.py`. Move it to one helper in `tests/lifecycle/utils.py`.' },
      { id: 's2', axes: ['standards'], sev: 'Nit', title: 'Mysterious name: run', file: CONFTEST, line: 22,
        evidence: 'run() runs a shell command and captures output; the name does not say so.', fix: 'Rename to sh_capture().',
        body: 'Rename `run` to `sh_capture`, so the name tells that it uses a shell and captures the output.' },
      { id: 'p1', axes: ['spec'], sev: 'Medium', title: 'Page image references are never checked', file: null, line: null,
        evidence: 'Test case TC-1001 asks to check the images on the install page. The tests replace them with local :ci tags.', fix: 'Check the page images with skopeo inspect when credentials exist.',
        body: 'Test case TC-1001 asks to check the image references on the install page. The tests replace them with local `:ci` tags, so this check never runs. Add a check with `skopeo inspect` when credentials exist.' },
    ],
  }
}
/** Round 2 outcome per sent comment (others: fixed). Later rounds fix everything. */
const OUTCOMES: Record<string, { kind: 'fixed' | 'notfixed' | 'answered'; note?: string; patch?: { line: number; text: string } }> = {
  c1: { kind: 'fixed', patch: { line: 11, text: '    out = Path(subprocess.check_output(["mktemp", "-d", "-p", "/var/tmp"], text=True).strip())' } },
  c2: { kind: 'answered', note: 'I kept the shell: the pipe is simpler that way. I added `set -o pipefail;` so a dpkg-deb failure now fails the fixture.',
    patch: { line: 14, text: '            f"set -o pipefail; dpkg-deb --fsys-tarfile {name}.deb | tar -x -C {out}",' } },
  s1: { kind: 'notfixed' },
  p1: { kind: 'answered', note: 'Out of scope for this MR: CI has no registry credentials for that check. I created ABC-105 for it.' },
}
const NEW_IN_ROUND_2: ReviewComment = {
  id: 'r2-1', axes: ['correctness'], sev: 'Low', title: '/var/tmp can be on a small root disk', round: 2, file: CONFTEST, line: 11,
  evidence: 'The new -p /var/tmp puts 6.5 GiB on the root file system. The CI VMs have a 20 GiB root disk.', fix: 'Check the free space first, and skip with a clear message when it is too small.',
  body: 'The archives now go to `/var/tmp`, which is on the root disk (20 GiB on the CI VMs). Check the free space before the extract, and skip the test with a clear message when there is not enough.',
}

const sessionCbs = new Set<(s: Session[]) => void>()
const changedSessions = () => sessionCbs.forEach((cb) => cb(sessions.map((s) => ({ ...s }))))
const reviews = new Map<string, { review: Review; state: ReviewState }>()
const reviewCbs = new Set<(id: string) => void>()
const view = (id: string): ReviewView | undefined => {
  const r = reviews.get(id)
  return r && structuredClone({ review: r.review, state: r.state })
}

/** The reviewer's next round: sent comments get a result, dismissed ones go, new ones come. Like the review-mr skill. */
function nextRound(id: string, full: boolean) {
  const r = reviews.get(id)
  if (!r) return
  const { review, state } = r
  if (full) return reviewCbs.forEach((cb) => cb(id)) // nothing new in the dummy branch
  const round = review.round + 1
  const sent = [...review.comments, ...state.mine].filter((c) => state.decisions[c.id]?.status === 'confirmed' && review.results[c.id]?.kind !== 'fixed')
  const results = { ...review.results }
  const lines = review.sources[CONFTEST].split('\n')
  for (const c of sent) {
    const o = review.round === 1 ? OUTCOMES[c.id] : undefined
    results[c.id] = { kind: o?.kind ?? 'fixed', round, ...(o?.note && { note: o.note }) }
    if (o?.patch) lines[o.patch.line - 1] = o.patch.text
  }
  const dismissed = new Set(Object.entries(state.decisions).filter(([, d]) => d.status === 'dismissed').map(([k]) => k))
  const comments = [
    ...review.comments.filter((c) => !dismissed.has(c.id)).map((c) => ({ ...c, body: state.decisions[c.id]?.body ?? c.body })),
    ...state.mine.filter((c) => !dismissed.has(c.id)),
    ...(review.round === 1 ? [NEW_IN_ROUND_2] : []),
  ]
  const sha = HEADS[Math.min(round - 1, HEADS.length - 1)]
  reviews.set(id, { review: { ...review, sha, round, results, comments, sources: { ...review.sources, [CONFTEST]: lines.join('\n') } }, state: { sha, decisions: {}, mine: [] } })
  reviewCbs.forEach((cb) => cb(id))
}

// ---- Fake terminals: Claude tabs show a canned Claude Code screen, shells a prompt. Typing echoes. ----

type DataCb = (id: string, data: string) => void
const dataCbs = new Set<DataCb>()
const emit = (id: string, data: string) => dataCbs.forEach((cb) => cb(id, data))
const isShell = (id: string) => id.includes(':shell:')
const typed = new Map<string, string>()
const PROMPT_CLAUDE = '\r\n\x1b[2m────────────────────────────────────────\x1b[0m\r\n> '
const PROMPT_SHELL = '\r\n\x1b[32mdemo\x1b[0m ~/repos/acme % '
const say = (text: string) => `\r\n\x1b[38;5;173m●\x1b[0m ${text}` + PROMPT_CLAUDE

function banner(id: string): string {
  const s = sessions.find((x) => x.id === id)
  const head = `\x1b[38;5;173m✻\x1b[0m Claude Code \x1b[2m(prototype, not a real session)\x1b[0m\r\n\r\n\x1b[2m> ${s?.firstPrompt || 'New session'}\x1b[0m\r\n`
  return head + say('I made the changes and the tests pass. Next step: review the branch.')
}

function submitted(id: string, line: string) {
  const s = sessions.find((x) => x.id === id)
  if (s?.review && /^\/review-mr (?!--)/.test(line)) {
    setTimeout(() => {
      reviews.set(id, { review: firstReview(), state: { sha: HEADS[0], decisions: {}, mine: [] } })
      reviewCbs.forEach((cb) => cb(id))
      emit(id, say('Review done: 5 comments. One merges a Correctness and a Standards comment on the same line. Decide on them in the Review Desk above.'))
    }, 2500)
    return emit(id, say('Starting the Correctness, Standards and Spec subagents…'))
  }
  if (s?.review && /^\/review-mr --(round|full)/.test(line)) {
    const full = line.includes('--full')
    setTimeout(() => {
      nextRound(id, full)
      emit(id, say(full ? 'Full review done: no new comments.' : 'Round done. The Review Desk shows the results.'))
    }, 2500)
    return emit(id, say(full ? 'Reviewing the whole branch again…' : 'Reviewing the new commits…'))
  }
  emit(id, isShell(id) ? PROMPT_SHELL : say('\x1b[2m(prototype) Claude would answer here.\x1b[0m'))
}

export function protoApi(real: Api): Api {
  return {
    home: HOME,
    mac: real.mac,
    shellName: 'zsh',
    listSessions: async () => sessions.map((s) => ({ ...s })),
    onFork: () => () => {},
    onForkError: () => () => {},
    onSessions: (cb) => {
      sessionCbs.add(cb)
      return () => void sessionCbs.delete(cb)
    },
    updateMeta: async (id, patch) => {
      const s = sessions.find((x) => x.id === id)
      if (s) Object.assign(s, patch)
    },
    reorder: async (ids) => ids.forEach((id, i) => {
      const s = sessions.find((x) => x.id === id)
      if (s) s.order = i
    }),
    newSession: async (cwd, prompt, provider = 'claude') => {
      const id = sessionId(provider, `demo-${crypto.randomUUID().slice(0, 8)}`)
      sessions.unshift(fake(id, { provider, cwd, firstPrompt: prompt, isNew: !prompt, status: 'In Progress', order: -1, createdAt: new Date().toISOString(), lastActiveAt: new Date().toISOString(), messageCount: 0 }))
      return id
    },
    listCodexModels: async () => [],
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
    review: {
      defaults: async (sessionId) => {
        const r = reviews.get(sessionId)
        const existing = r && {
          round: r.review.round,
          comments: r.review.comments.length + r.state.mine.length,
          decided: Object.keys(r.state.decisions).length,
          at: Date.now() - 3 * 3600_000,
          outdated: true,
        }
        return { base: 'origin/master', from: 'MR !12830', uncommitted: 2, ...(existing && { existing }) }
      },
      start: async (sessionId, setup, fresh) => {
        const s = sessions.find((x) => x.id === sessionId)
        const clean = cleanSetup(setup)
        if (!s || !clean) return false
        s.review = { ...clean, ...(fresh ? { started: Date.now() } : s.review?.started && { started: s.review.started }) }
        if (fresh) reviews.delete(sessionId) // the new review appears once the fake terminal gets the /review-mr line
        reviewCbs.forEach((cb) => cb(sessionId))
        changedSessions()
        return true
      },
      stop: async (sessionId) => {
        const s = sessions.find((x) => x.id === sessionId)
        if (s) delete s.review
        changedSessions()
      },
      get: async (id) => view(id) ?? { state: { sha: '', decisions: {}, mine: [] } },
      decide: async (id, commentId, d) => {
        const r = reviews.get(id)
        if (!r) return undefined
        if (d) r.state.decisions[commentId] = d
        else delete r.state.decisions[commentId]
        return view(id)
      },
      addComment: async (id, file, line, body) => {
        const r = reviews.get(id)
        if (!r) return undefined
        const c: ReviewComment = { id: `you-${Date.now().toString(36)}`, axes: ['you'], title: body.split('\n')[0].slice(0, 80), file, line: file ? line : null, body }
        r.state.mine.push(c)
        r.state.decisions[c.id] = { status: 'confirmed' }
        return view(id)
      },
      removeComment: async (id, commentId) => {
        const r = reviews.get(id)
        if (!r) return undefined
        r.state.mine = r.state.mine.filter((c) => c.id !== commentId)
        delete r.state.decisions[commentId]
        return view(id)
      },
      onChanged: (cb) => {
        reviewCbs.add(cb)
        return () => void reviewCbs.delete(cb)
      },
    },
    pty: {
      open: async (id) => {
        setTimeout(() => emit(id, isShell(id) ? 'Prototype shell: nothing runs.' + PROMPT_SHELL : banner(id)), 50)
        return true
      },
      write: (id, data) => {
        for (const ch of data) {
          if (ch === '\r') {
            const line = typed.get(id) ?? ''
            typed.set(id, '')
            submitted(id, line)
          } else if (ch === '\x7f') {
            typed.set(id, (typed.get(id) ?? '').slice(0, -1))
            emit(id, '\b \b')
          } else if (ch >= ' ') {
            typed.set(id, (typed.get(id) ?? '') + ch)
            emit(id, ch)
          }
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
