import { spawnSync } from 'node:child_process'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

const commit = spawnSync('git', ['rev-parse', '--short', 'HEAD'], {
  cwd: new URL('.', import.meta.url),
  encoding: 'utf8',
})

export default defineConfig({
  main: {
    define: { __BUILD_COMMIT__: JSON.stringify(commit.status === 0 ? commit.stdout.trim() : '') },
  },
  preload: {},
  renderer: { plugins: [react()] },
})
