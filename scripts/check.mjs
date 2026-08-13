import { access, readFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url)
const required = [
  'electron/main.mjs',
  'electron/preload.cjs',
  'config/desktop.patch.yml',
  'renderer/index.html',
  'renderer/styles.css',
  'renderer/app.js',
]

for (const file of required) {
  await access(new URL(file, root), constants.R_OK)
}

const manifest = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))
if (manifest.main !== 'electron/main.mjs') throw new Error('package.json main entry is invalid')
if (!manifest.dependencies?.['@deepseek-ai/dsh']) throw new Error('Harness runtime dependency is missing')
if (!manifest.devDependencies?.electron) throw new Error('Electron dependency is missing')

const main = await readFile(new URL('electron/main.mjs', root), 'utf8')
for (const invariant of ['127.0.0.1', 'DSH_HOME', '--expose-internals', 'app.getAppPath()', 'desktop.patch.yml', 'contextIsolation: true', 'nodeIntegration: false']) {
  if (!main.includes(invariant)) throw new Error(`Desktop security invariant missing: ${invariant}`)
}

console.log(`Desktop source check passed (${required.length} required files).`)
