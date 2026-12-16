import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApi } from '../api.mjs'
import { legan } from '../home.mjs'
import { createRunner } from '../runner.mjs'
import { fakeBackend } from './fake-backend.mjs'
import { fakeClaude, fakeCodex } from './fake-agents.mjs'

// A fake backend, both fake agents, a paired LEGAN_HOME in a temp folder, and helpers to start runners on it.
export async function setup(t, { backend: options = {}, ...runnerOptions } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-runner-test-'))
  const backend = await fakeBackend({ holdMs: 200, ...options })
  const commands = { claude: fakeClaude(dir), codex: fakeCodex(dir) }
  const home = legan(join(dir, 'home'))
  const runners = []
  t.after(async () => {
    await Promise.all(runners.map(r => r.close()))
    await backend.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const config = await pair(backend, home)
  return {
    dir, backend, commands, home, config,
    // Starts a runner in this process. lines holds what it logged.
    start(options = {}) {
      const lines = []
      const runner = createRunner({
        home, api: createApi(config), commands, log: line => lines.push(line),
        killGraceMs: 500, heartbeatMs: 300, retryMs: [50, 100, 200], pollRetryMs: [50, 100, 200], ...runnerOptions, ...options,
      })
      runners.push(runner)
      const ended = runner.run()
      return { runner, lines, ended }
    },
  }
}

export async function pair(backend, home) {
  const api = createApi({ server: backend.url })
  const { token, machineId } = await api.pair({ code: backend.pairingCode(), name: 'test-computer', os: 'Linux' })
  const config = { server: api.origin, machineId, name: 'test-computer', token }
  home.writeConfig(config)
  return config
}

export const sleep = ms => new Promise(ok => setTimeout(ok, ms))
export async function eventually(check, label, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await check()) return
  throw new Error(`Timed out waiting for ${label}`)
}
export const types = events => events.map(e => e.type)
