import test from 'node:test'
import { spawn, execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir, cpus } from 'node:os'
import { join } from 'node:path'
import { repo } from './runs.mjs'
const HEAD_AT = '2f64ac8af0ca37d87bf5dadae53214669302aaee', BASE_AT = 'be8131783c48431c7f2954df14a9e7e12be95a44', EACH = 125, MODES = ['plain', 'reply', 'old', 'plain']
test('random logout rounds', { timeout: 40 * 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rounds-')); const out = process.env.CI_ARTIFACTS_DIR ?? dir; mkdirSync(out, { recursive: true })
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
  for (const [side, at] of [['head', HEAD_AT], ['base', BASE_AT]]) { mkdirSync(join(dir, side)); execFileSync('bash', ['-c', `git archive ${at} app/src shared site/src/kept.js | tar x -C ${join(dir, side)}`], { cwd: repo }); writeFileSync(join(dir, side, 'package.json'), '{"type":"module"}') }
  cpSync(join(repo, 'ci/verify/core/rounds'), join(dir, 'sim'), { recursive: true })
  mkdirSync(join(dir, 'node_modules/react'), { recursive: true }); writeFileSync(join(dir, 'node_modules/react/package.json'), '{"name":"react","type":"module","exports":"./i.js"}')
  writeFileSync(join(dir, 'node_modules/react/i.js'), 'useCallback useEffect useMemo useSyncExternalStore useState useRef useLayoutEffect createContext'.split(' ').map(n => `export const ${n} = () => {}`).join('\n'))
  const base = 100000 + Math.floor(Math.random() * 40000) * 1000; const jobs = []
  const run = (side, mode, from) => new Promise(done => { const c = spawn('node', ['--no-warnings', join(dir, 'sim/random.mjs'), side, String(from), String(EACH / 5), mode]); let s = '', e = ''; c.stdout.on('data', d => { s += d }); c.stderr.on('data', d => { e += d }); c.on('exit', () => done({ side, mode, from, result: s.trim().split('\n').at(-1), e: e.slice(-300) })) })
  MODES.forEach((mode, i) => { for (let k = 0; k < 5; k++) for (const side of ['head', 'base']) jobs.push([side, mode, base + i * 200 + k * EACH / 5]) })
  const results = []; await Promise.all(Array.from({ length: Math.min(4, cpus().length) }, async () => { for (let j; (j = jobs.shift());) results.push(await run(...j)) }))
  writeFileSync(join(out, 'rounds.json'), JSON.stringify(results)); for (const r of results) console.log('ROUNDS ' + JSON.stringify(r).slice(0, 700))
})
