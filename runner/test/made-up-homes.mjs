import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import './only-made-up.cjs'
import { looksLikeKey, watchValues } from './kept-values.mjs'
import { refuseRealPrograms } from './real-programs.mjs'

const SESSION = /^(?:ANTHROPIC|CLAUDE|OPENAI|CODEX)|_PROXY$/i
function opened(folder) {
  chmodSync(folder, 0o700)
  for (const one of readdirSync(folder, { withFileTypes: true })) if (one.isDirectory()) opened(join(folder, one.name))
}
function remove(folder) {
  try { opened(folder) } catch {}
  try { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch {}
}
const HOUR = 60 * 60 * 1000
const ownAndOld = folder => {
  const at = lstatSync(folder, { throwIfNoEntry: false })
  return !!at?.isDirectory() && (!process.getuid || at.uid === process.getuid()) && Date.now() - at.mtimeMs > HOUR
}
const gone = pid => { try { process.kill(pid, 0); return false } catch (error) { return error.code === 'ESRCH' } }

for (const one of readdirSync(tmpdir(), { withFileTypes: true })) {
  const [, pid] = /^legan-t(\d+)-\w{6}$/.exec(one.name) ?? []
  if (pid && ownAndOld(join(tmpdir(), one.name)) && gone(Number(pid))) remove(join(tmpdir(), one.name))
}
const root = realpathSync(mkdtempSync(join(tmpdir(), `legan-t${process.pid}-`)))
const [home, temp, said] = ['home', 't', 'opened'].map(name => join(root, name))
for (const folder of [home, temp]) mkdirSync(folder)
const removed = Object.fromEntries(Object.entries(process.env).filter(([name]) => SESSION.test(name) || looksLikeKey(name.replace(/^LEGAN_/i, ''))))
for (const name of Object.keys(removed)) delete process.env[name]
const { found, look } = watchValues(root, removed)
Object.assign(process.env, {
  HOME: home, USERPROFILE: home, TMPDIR: temp, TMP: temp, TEMP: temp, LEGAN_HOME: join(home, '.legan'), CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'codex'), LEGAN_OPENED: said, LEGAN_TEST_PROCESS: String(process.pid),
  NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require=${JSON.stringify(fileURLToPath(new URL('only-made-up.cjs', import.meta.url)))}`.trim(),
})
refuseRealPrograms(root)
process.on('exit', () => {
  look(root)
  if (existsSync(said)) console.error(`Tests read only folders they made. These opened others:\n${readFileSync(said, 'utf8')}`)
  if (found.size) console.error(`Tests keep no copy of the environment. A record or the output held the value of: ${[...found].join(', ')}`)
  if (existsSync(said) || found.size) process.exitCode = 1
  remove(root)
})
