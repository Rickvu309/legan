import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync, chmodSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function legan(home = process.env.LEGAN_HOME || join(homedir(), '.legan')) {
  const path = name => join(home, name)
  const ensure = () => mkdirSync(home, { recursive: true, mode: 0o700 })

  return {
    home,
    tasks: path('tasks'),
    log: path('runner.log'),
    disconnected: path('disconnected'),
    background: path('background.pid'),
    ensure,
    readConfig: () => readJson(path('runner.json')),
    writeConfig(config) {
      ensure()
      writePrivate(path('runner.json'), config)
      if (process.platform === 'win32') onlyMe(path('runner.json'))
    },
    readState: () => readJson(path('runner-state.json')) ?? { runs: {}, folders: {} },
    writeState(state) {
      ensure()
      writePrivate(path('runner-state.json'), state)
    },
    lock() {
      ensure()
      const file = path('runner.lock')
      const holder = Number(existsSync(file) && readFileSync(file, 'utf8'))
      if (holder && holder !== process.pid && alive(holder)) return holder
      writeFileSync(file, String(process.pid), { mode: 0o600 })
      return null
    },
    unlock() {
      const file = path('runner.lock')
      if (existsSync(file) && Number(readFileSync(file, 'utf8')) === process.pid) rmSync(file)
    },
  }
}

export function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

export function onlyMe(file) {
  const system32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
  const whoami = spawnSync(join(system32, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { windowsHide: true, encoding: 'utf8' })
  const sid = /"(S-1-[\d-]+)"/.exec(whoami.stdout ?? '')?.[1]
  const user = sid ? `*${sid}` : process.env.USERNAME
  const icacls = args => spawnSync(join(system32, 'icacls.exe'), [file, ...args], { windowsHide: true, encoding: 'utf8' })
  const reset = icacls(['/reset'])
  const result = reset.status === 0 ? icacls(['/inheritance:r', '/grant:r', `${user}:F`]) : reset
  if (result.status !== 0) throw new Error(`Couldn't make ${file} readable only by you: ${(result.stdout || result.stderr || '').trim()}`)
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw new Error(`${file} is not readable JSON. Move it away and pair again.`)
  }
}

function writePrivate(file, value) {
  const temp = `${file}.${process.pid}.tmp`
  const fd = openSync(temp, 'w', 0o600)
  try {
    writeSync(fd, JSON.stringify(value, null, 2) + '\n')
  } finally {
    closeSync(fd)
  }
  chmodSync(temp, 0o600)
  renameSync(temp, file)
}
