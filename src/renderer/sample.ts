import type { Session } from '../shared/types'

// ponytail: milestone 1 only. Replaced by real history in milestone 2.
const h = (hours: number) => new Date(Date.now() - hours * 3600e3).toISOString()
const base = { historyMissing: false, cwdExists: true, links: [] }

export const SAMPLE: Session[] = [
  { ...base, id: '3f2a91c4', name: 'Refactor inference config', cwd: '~/repos/acme', gitBranch: 'feat/infer-cfg', status: 'In Progress', tags: ['acme', 'backend'], pinned: true, description: 'Split the monolithic inference config into one file per model.', notes: 'Where we are: loader done, tests failing on legacy models.\nStill to ask: can we drop the v1 format?', firstPrompt: 'Help me split config/inference.yaml into one file per model', createdAt: '2026-09-22T09:00:00Z', lastActiveAt: h(2), messageCount: 84 },
  { ...base, id: 'b71e0d22', name: 'Retro prep sprint 42', cwd: '~/notes/retros', gitBranch: 'main', status: 'In Progress', tags: ['retro', 'less'], pinned: true, description: 'Format and questions for the overall retro.', notes: 'Where we are: format picked.\nStill to ask: timebox per team?', firstPrompt: 'Suggest a retro format for 4 teams, 90 minutes', createdAt: '2026-09-25T09:00:00Z', lastActiveAt: h(5), messageCount: 31 },
  { ...base, id: 'e5d3f810', name: '', cwd: '~/repos/acme', gitBranch: 'fix/opcua-timeout', status: 'In Progress', tags: [], pinned: false, description: '', notes: '', firstPrompt: 'Fix the flaky OPC-UA connection test in CI', createdAt: '2026-09-23T09:00:00Z', lastActiveAt: h(26), messageCount: 12 },
  { ...base, id: '4ab8c2f1', name: 'Moderateset spec', cwd: '~/repos/moderateset', gitBranch: 'main', status: 'In Progress', tags: ['moderateset'], pinned: false, description: 'Session browser with built-in terminal tabs.', notes: 'Still to ask: drag and drop library?', firstPrompt: 'Scaffold an Electron + TypeScript app with React', createdAt: '2026-09-27T09:00:00Z', lastActiveAt: h(30), messageCount: 46 },
  { ...base, id: '9c04aa7e', name: 'Sprint metrics script', cwd: '~/repos/sprint-metrics', gitBranch: 'main', status: 'Parked', tags: ['metrics', 'jira'], pinned: false, description: 'Export cycle time per team from Jira.', notes: 'Parked until Jira API token is sorted.', firstPrompt: 'Write a script that pulls cycle time per team from Jira', createdAt: '2026-09-18T09:00:00Z', lastActiveAt: h(75), messageCount: 57 },
  { ...base, id: '77f1e9b3', name: 'Onboarding checklist', cwd: '~/notes/onboarding', gitBranch: 'main', status: 'Done', tags: ['people'], pinned: false, description: 'First-week checklist for new team members.', notes: '', firstPrompt: 'Turn these bullet points into an onboarding checklist', createdAt: '2026-09-09T09:00:00Z', lastActiveAt: h(290), messageCount: 19 },
]
