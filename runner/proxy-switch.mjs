import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { alive } from './home.mjs'

const read = file => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

export function proxySwitch(home) {
  const chosen = join(home.home, 'proxy.json')
  const running = join(home.home, 'proxy-live.json')
  const write = (file, value) => {
    home.ensure()
    writeFileSync(file, JSON.stringify(value) + '\n', { mode: 0o600 })
  }
  return {
    on: () => read(chosen)?.on === true,
    turn: on => write(chosen, { on }),
    live: value => value ? write(running, value) : rmSync(running, { force: true }),
    listening() {
      const live = read(running)
      return live && alive(live.pid) ? live.address : null
    },
  }
}
