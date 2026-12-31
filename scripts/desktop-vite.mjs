import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const mode = process.argv[2] === 'dev' ? 'dev' : 'build'
const viteEntry = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url))
const args = mode === 'dev' ? [viteEntry, '--host', '127.0.0.1', '--port', '1420', '--strictPort'] : [viteEntry, 'build']
const result = spawnSync(process.execPath, args, {
  cwd: fileURLToPath(new URL('..', import.meta.url)),
  stdio: 'inherit',
  env: { ...process.env, VITE_DESKTOP_BUILD: 'true' },
})
if (result.error) throw result.error
process.exit(result.status ?? 1)
