import { spawnSync } from 'node:child_process'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const command = process.argv[2] === 'dev' ? 'dev' : 'build'
const generatedConfig = fileURLToPath(new URL('../src-tauri/tauri.generated.json', import.meta.url))

let localEnvText = ''
try { localEnvText = await readFile(new URL('../.env.local', import.meta.url), 'utf8') } catch { /* Environment variables may be supplied by the shell or CI. */ }
const localUrl = localEnvText.match(/^\s*VITE_SUPABASE_URL\s*=\s*(.*?)\s*$/m)?.[1]?.replace(/^['"]|['"]$/g, '').trim() ?? ''
const supabaseUrl = process.env.VITE_SUPABASE_URL || localUrl
let supabaseOrigin = ''
if (supabaseUrl) {
  try { supabaseOrigin = new URL(supabaseUrl).origin } catch { throw new Error('VITE_SUPABASE_URL must be a valid URL.') }
}
const devCsp = command === 'dev'
const csp = `default-src 'self'; base-uri 'self'; object-src 'none'; script-src 'self'${devCsp ? " 'unsafe-eval'" : ''}; script-src-attr 'none'; style-src 'self'${devCsp ? " 'unsafe-inline'" : ''}; style-src-attr 'none'; img-src 'self' asset: http://asset.localhost data:; font-src 'self'; connect-src 'self' ipc: http://ipc.localhost${devCsp ? ' ws://localhost:1420' : ''}${supabaseOrigin ? ` ${supabaseOrigin}` : ''}; worker-src 'none'; manifest-src 'none'; form-action 'self'; frame-ancestors 'none'`

function runNpm(args) {
  const executable = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const result = spawnSync(executable, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, VITE_DESKTOP_BUILD: 'true' } })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`Tauri command failed with exit code ${result.status ?? 'unknown'}.`)
}

await writeFile(generatedConfig, JSON.stringify({ app: { security: { csp } } }), 'utf8')
try {
  runNpm(['exec', '--yes', '--package=@tauri-apps/cli@2', '--', 'tauri', 'icon', 'public/app-icon-512.svg', '--output', 'src-tauri/icons'])
  runNpm(['exec', '--yes', '--package=@tauri-apps/cli@2', '--', 'tauri', command, '--config', 'src-tauri/tauri.generated.json', ...process.argv.slice(3)])
} finally {
  await rm(generatedConfig, { force: true })
}
