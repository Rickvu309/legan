import test from 'node:test'
import { spawn, execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir, cpus } from 'node:os'
import { join } from 'node:path'
import { repo } from './runs.mjs'
const HEAD_AT = '5c0adf8a60f491bba7f4696f39f8c241ded83ca5', BASE_AT = '950015b69d57d884e704aab4bbfc3244118af671', EACH = 125, MODES = ['plain', 'reply', 'old', 'plain']
test('random logout rounds', { timeout: 40 * 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rounds-')); const out = process.env.CI_ARTIFACTS_DIR ?? dir; mkdirSync(out, { recursive: true })
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
  for (const [side, at] of [['new', HEAD_AT], ['main', BASE_AT]]) { mkdirSync(join(dir, side)); execFileSync('bash', ['-c', `git archive ${at} app/src shared site/src/kept.js | tar x -C ${join(dir, side)}`], { cwd: repo }); writeFileSync(join(dir, side, 'package.json'), '{"type":"module"}') }
  cpSync(join(dir, 'new'), join(dir, 'head'), { recursive: true }); cpSync(join(dir, 'main'), join(dir, 'base'), { recursive: true })
  cpSync(join(repo, 'ci/verify/core/rounds'), join(dir, 'sim'), { recursive: true })
  mkdirSync(join(dir, 'node_modules/react'), { recursive: true }); writeFileSync(join(dir, 'node_modules/react/package.json'), '{"name":"react","type":"module","exports":"./i.js"}')
  writeFileSync(join(dir, 'node_modules/react/i.js'), 'useCallback useEffect useMemo useSyncExternalStore useState useRef useLayoutEffect createContext'.split(' ').map(n => `export const ${n} = () => {}`).join('\n'))
  const jobs = []
  const run = (side, mode, from) => new Promise(done => { const c = spawn('node', ['--no-warnings', join(dir, 'sim/random.mjs'), side, String(from), String(EACH / 5), mode]); let s = '', e = ''; c.stdout.on('data', d => { s += d }); c.stderr.on('data', d => { e += d }); c.on('exit', () => done({ side, mode, from, result: s.trim().split('\n').at(-1), e: e.slice(-300) })) })
  for (const base of [26221000, 27599000, 27751000, 31961000]) MODES.forEach((mode, i) => { for (let k = 0; k < 5; k++) for (const side of ['new', 'main']) jobs.push([side, mode, base + i * 200 + k * EACH / 5]) })
  const results = []; await Promise.all(Array.from({ length: Math.min(4, cpus().length) }, async () => { for (let j; (j = jobs.shift());) results.push(await run(...j)) }))
  writeFileSync(join(out, 'rounds.json'), JSON.stringify(results)); for (const r of results) console.log('ROUNDS ' + JSON.stringify(r).slice(0, 700))
})
