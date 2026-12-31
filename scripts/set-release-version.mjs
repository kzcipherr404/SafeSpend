import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const version = (process.argv[2] ?? '').replace(/^v/, '')
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error('Release tags must look like v1.2.3.')

for (const path of ['package.json', 'package-lock.json', 'src-tauri/tauri.conf.json']) {
  const absolute = fileURLToPath(new URL(`../${path}`, import.meta.url))
  const value = JSON.parse(await readFile(absolute, 'utf8'))
  value.version = version
  if (path === 'package-lock.json' && value.packages?.['']) value.packages[''].version = version
  await writeFile(absolute, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

const cargoPath = fileURLToPath(new URL('../src-tauri/Cargo.toml', import.meta.url))
const cargo = await readFile(cargoPath, 'utf8')
await writeFile(cargoPath, cargo.replace(/^version\s*=\s*"[^"]+"/m, `version = "${version}"`), 'utf8')
