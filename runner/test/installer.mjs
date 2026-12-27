import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { isOn, SWITCH } from './real-processes.mjs'

const MAY_NAME_MAIN = [/^legan_main\(\) \{$/m, /^ {4}printf 'legan_main "\$@"\\n'$/m, /^ {4}case "\$script" in '#!'\*'legan_main "\$@"'\) exec bash -c "\$script" legan --uninstall ;; esac$/m]

export function withoutItsStart(script) {
  const cut = script.replace(/legan_main "\$@"\s*$/, '')
  assert.ok(!MAY_NAME_MAIN.reduce((text, known) => text.replace(known, ''), cut).includes('legan_main'), 'the installer is read here without the line that starts it')
  return cut
}

const within = (path, folder) => path.startsWith(`${folder}/`)

function realPlace(path) {
  try {
    return realpathSync.native(path)
  } catch {
    return dirname(path) === path ? path : realPlace(dirname(path))
  }
}

export function onlyMadeUp(dir, folders) {
  const inside = path => typeof path === 'string' && path.startsWith('/') && within(resolve(path), dir) && [path, resolve(path)].every(one => within(`${realPlace(one)}/`, realpathSync.native(dir)))
  assert.ok(within(dir, tmpdir()) && folders.length > 0 && folders.every(inside), 'only a made-up home in its own temp folder')
}

export function startMadeUp(dir, args, env) {
  assert.ok(isOn(), `the installer runs in CI only, with ${SWITCH}=1`)
  const [tools] = env.PATH.split(':')
  onlyMadeUp(dir, [env.HOME, env.LEGAN_HOME, tools, ...['XDG_CONFIG_HOME', 'TMPDIR'].filter(name => name in env).map(name => env[name])])
  for (const tool of ['systemctl', 'launchctl', 'loginctl']) assert.ok(existsSync(join(tools, tool)), `only a made-up ${tool}`)
  const { status, stdout, stderr } = spawnSync('bash', args, { encoding: 'utf8', env })
  return { status, output: stdout + stderr, stdout, stderr }
}

export function onlyFunctions(names, text = installer()) {
  const lines = text.split('\n')
  const source = names.map(name => {
    const starts = lines.flatMap((line, at) => new RegExp(`(?:^|[\\s;{(])${name}\\s*\\(\\s*\\)`).test(line) ? [at] : [])
    assert.ok(starts.length === 1 && lines[starts[0]] === `${name}() {`, `${name} is in the installer once`)
    const end = lines.indexOf('}', starts[0])
    assert.ok(end > 0, `${name} has an end`)
    return lines.slice(starts[0], end + 1).join('\n')
  }).join('\n')
  assert.deepEqual([...new Set(source.match(/legan_\w+/g))].filter(name => !names.includes(name)), [], 'no other function of the installer is called')
  return source
}

export const installer = () => readFileSync(new URL('../install/install.sh', import.meta.url), 'utf8').replace('@@NODE_CASES@@', '').replace('@@NODE_VERSION@@', '24.9.0').replace('@@RUNNER_VERSION@@', '0.2.0')
