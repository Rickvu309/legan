import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const folder = join(process.argv[2], 'runner')
writeFileSync(join(folder, 'marks.mjs'), `import { appendFileSync } from 'node:fs'
export const mark = (what, more = {}) => { try { appendFileSync('/tmp/compare-marks.jsonl', JSON.stringify({ at: performance.timeOrigin + performance.now(), side: 'runner', what, ...more }) + '\\n') } catch {} }
`)
if (process.argv[3] === 'only-rule') { openRule(); process.exit() }
const path = join(folder, 'runner.mjs')
let text = readFileSync(path, 'utf8')
function put(anchor, line, isBefore = false) {
  if (text.split(anchor).length !== 2) throw new Error(`Not found once: ${anchor}`)
  text = text.replace(anchor, () => isBefore ? line + anchor : anchor + line)
}
put("    runs.set(run.id, run)\n    log(`run ${run.id}: claimed", "    mark('claimed', { run: run.id, agent: run.agent, folder: run.folder, ask: run.ask })\n", true)
put('usualModel, silentMs: mostSilentMs, open } = AGENTS[run.agent]\n', "    mark('spawnAgent', { run: run.id })\n")
put('      const { problem, kept: found } = await run.checked\n', "      mark('signed in', { run: run.id })\n")
put('    const { temp } = reach\n', "    mark('reach ready', { run: run.id })\n")
put('    if (!going()) return drop()\n    try {\n      source = await sourceOf(run)\n', "    mark('server said yes', { run: run.id })\n", true)
put('    const { child, identity: command, stop } = launched\n', "    mark('started', { run: run.id })\n")
writeFileSync(path, `import { mark } from './marks.mjs'\n${text}`)
if (process.argv[3] === 'stand-in') openRule()
function openRule() {
  const at = join(folder, 'codex-sign-in.mjs')
  const rule = / && typeof config === 'object'\n[^\n]+/
  const own = readFileSync(at, 'utf8')
  if (!rule.test(own)) throw new Error('The rule about an own address was not found.')
  writeFileSync(at, own.replace(rule, " && [undefined, null, 'file'].includes(config.cli_auth_credentials_store)"))
}
