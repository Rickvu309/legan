import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync, chmodSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// Everything the runner keeps on this computer lives in one folder, ~/.legan unless LEGAN_HOME names another:
//   runner.json        { server, machineId, name, token }   the device token, mode 600
//   runner-state.json  { runs, folders }                     the runs in flight and the files already sent, mode 600
//   runner.lock        the pid of the runner that is polling, so two never claim work for the same folders
//   tasks/<folder>/    one folder per agent session, where the agent works
export function legan(home = process.env.LEGAN_HOME || join(homedir(), '.legan')) {
  const path = name => join(home, name)
  const ensure = () => mkdirSync(home, { recursive: true, mode: 0o700 })

  return {
    home,
    tasks: path('tasks'),
    readConfig: () => readJson(path('runner.json')),
    writeConfig(config) {
      ensure()
      writePrivate(path('runner.json'), config)
    },
    readState: () => readJson(path('runner-state.json')) ?? { runs: {}, folders: {} },
    writeState(state) {
      ensure()
      writePrivate(path('runner-state.json'), state)
    },
    // Takes the lock, or names the pid of the runner that holds it. A lock left by a killed runner is taken over.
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

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw new Error(`${file} is not readable JSON. Move it away and pair again.`)
  }
}

// Written to a new file opened with mode 600 and renamed over the old one, so a crash never leaves half a file
// and the token is never readable by other users, even for a moment.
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
