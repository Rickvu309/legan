import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { fakeAgent } from './fake-agents.mjs'
import { refuseServiceManagers } from './real-processes.mjs'

export function refuseRealPrograms(root) {
  const bin = join(root, 'real'), calls = join(root, 'real-calls.txt')
  mkdirSync(bin)
  for (const name of ['claude', 'codex', 'grok', 'tailscale']) {
    fakeAgent(bin, name, `require('node:fs').appendFileSync(${JSON.stringify(calls)}, ${JSON.stringify(name)} + ' ' + JSON.stringify(process.argv[2] ?? '').slice(1, -1).slice(0, 40) + '\\n')\nprocess.exit(1)\n`)
  }
  refuseServiceManagers(bin)
  process.env.PATH = [bin, process.env.PATH].join(delimiter)
  process.on('exit', () => {
    if (!existsSync(calls)) return
    const times = new Map()
    for (const call of readFileSync(calls, 'utf8').trimEnd().split('\n')) times.set(call, (times.get(call) ?? 0) + 1)
    console.error(`A test started a program of this computer. Give it a stand-in:\n${[...times].map(([call, n]) => `  ${call.trim()} (${n}×)`).join('\n')}`)
    process.exitCode ||= 1
  })
}
