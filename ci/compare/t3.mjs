import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLACE } from './service.mjs'
import { output, putClaude, until, withoutOwn } from './shared.mjs'

export const VERSION = '0.1.18'
const STAMP = join(import.meta.dirname, 'stamp.mjs')
const PORTS = { here: 3901, there: 3902 }

export async function openT3({ work, real, service, stops, out }) {
  const at = join(work, 't3')
  mkdirSync(at, { recursive: true })
  await output('npm', ['install', '--prefix', at, '--ignore-scripts', '--no-audit', '--no-fund', `t3@${VERSION}`])
  const { packages } = JSON.parse(readFileSync(join(at, 'package-lock.json'), 'utf8'))
  console.log(`T3 packages with install scripts, not run: ${Object.entries(packages).filter(([, one]) => one.hasInstallScript).map(([name, one]) => `${name.replace('node_modules/', '')}@${one.version}`).join(', ') || 'none'}`)
  const program = join(at, 'node_modules/.bin/t3')
  const side = {}
  for (const [place, port] of Object.entries(PORTS)) {
    const home = join(at, place)
    const base = join(home, '.t3')
    const project = join(home, 'shop')
    mkdirSync(join(base, 'userdata'), { recursive: true })
    mkdirSync(project, { recursive: true })
    putClaude(join(home, 'bin'), { real, service, email: 'person@compare.test' })
    const env = { ...withoutOwn(), HOME: home, PATH: `${join(home, 'bin')}:${process.env.PATH}`, T3CODE_TELEMETRY_ENABLED: 'false' }
    const t3 = (...args) => output(program, args, { env, cwd: project })
    writeFileSync(join(project, 'README.md'), '# Shop\n')
    for (const args of [['init', '-q', '-b', 'main'], ['add', '-A'], ['-c', 'user.name=Person', '-c', 'user.email=person@compare.test', 'commit', '-qm', 'Start']]) await output('git', args, { cwd: project, env })
    const log = openSync(join(out, `t3-${place}.txt`), 'a')
    const child = spawn(program, ['serve', '--host', '127.0.0.1', '--port', String(port), '--base-dir', base], { env, cwd: project, stdio: ['ignore', log, log] })
    stops.push(() => child.kill('SIGTERM'))
    await until(() => fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) }).then(res => res.status < 500, () => false), `T3 on ${port}`)
    await t3('environment', 'name', place === 'here' ? 'First computer' : PLACE, '--base-dir', base)
    console.log((await t3('project', 'add', project, '--base-dir', base)).trim())
    side[place] = { base, t3, project, env }
  }
  const pairing = JSON.parse(await side.there.t3('auth', 'pairing', 'create', '--json', '--base-dir', side.there.base))
  console.log((await side.here.t3('environment', 'link', `http://127.0.0.1:${PORTS.there}`, '--pairing-code', pairing.credential, '--access', 'full-access', '--base-dir', side.here.base)).trim())
  let started = 0
  return {
    async start(message, place) {
      const { base, project, env } = side[place]
      const file = join(at, `stamp-${++started}`)
      let ended = null
      output(program, ['thread', 'start', project, message, '--provider', 'claudeAgent', '--model', 'claude-sonnet-5-5', '--wait', '--json', '--base-dir', base], { env: { ...env, STAMP_FILE: file, STAMP_NOTES: join(out, 'stamps.txt'), NODE_OPTIONS: `--import ${STAMP}` }, cwd: project })
        .then(said => { ended = { said } }, error => { ended = { error } })
      await until(() => existsSync(file) || ended, 'T3 to send the request')
      if (ended?.error) throw ended.error
      return {
        began: existsSync(file) ? Number(readFileSync(file, 'utf8')) : NaN,
        async isDone() {
          if (ended?.error) throw ended.error
          return !!ended
        },
      }
    },
  }
}
