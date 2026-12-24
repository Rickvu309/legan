import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const [tree, count] = [resolve(process.argv[2]), Number(process.argv[3])]
const TESTS = ['a stop during the install command', 'a save that was cut short']
const dir = mkdtempSync(join(tmpdir(), 'rounds-'))
const totals = {}
const queue = Array.from({ length: count }, (_, i) => TESTS.map((name, j) => ({ round: i + 1, name, j }))).flat()
async function one({ round, name, j }) {
  const out = join(dir, `${round}-${j}`)
  const began = Date.now()
  const env = { ...process.env, WATCH_OUT: out }
  const child = spawn(process.execPath, ['--import', resolve(import.meta.dirname, 'watch.mjs'), '--test-timeout=100000', `--test-name-pattern=${name}`, 'runner/test/builds.test.mjs'], { cwd: tree, env, stdio: ['ignore', 'pipe', 'ignore'] })
  let text = ''
  child.stdout.on('data', data => { text += data })
  const code = await new Promise(ok => child.on('close', ok))
  const passed = Number(text.match(/pass (\d+)/)?.[1] ?? 0)
  const seconds = (Date.now() - began) / 1000
  const total = totals[name] ??= { rounds: 0, red: 0, empty: 0, left: 0, longest: 0, kills: {} }
  total.rounds++
  total.longest = Math.max(total.longest, seconds)
  if (code !== 0) total.red++
  if (!passed && code === 0) total.empty++
  const lines = existsSync(out) ? readFileSync(out, 'utf8').trim().split('\n').filter(Boolean) : []
  for (const line of lines.filter(line => line.startsWith('KILL'))) total.kills[line.slice(5)] = (total.kills[line.slice(5)] ?? 0) + 1
  const left = lines.filter(line => line.startsWith('LEFT'))
  if (left.length) total.left++
  if (code !== 0 || left.length || seconds > 25) {
    const why = [...text.matchAll(/(did not settle|waited too long|timed out|AssertionError|Timed out)[^\n]{0,60}/g)].slice(0, 2).map(m => m[1]).join(', ')
    console.log(`round ${round}, test ${j + 1}: ${code === 0 ? 'green' : 'RED'} in ${seconds.toFixed(1)} s ${why}`)
    for (const line of left) console.log(`   ${line}`)
    if (!left.length) console.log('   the group was empty when it was looked at')
  }
}
await Promise.all([1, 2, 3].map(async () => { while (queue.length) await one(queue.shift()) }))
console.log(JSON.stringify(totals, null, 1))
