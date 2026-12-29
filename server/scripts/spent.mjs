import childProcess from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { basename } from 'node:path'
const kinds = {}
const spawn = childProcess.spawn
childProcess.spawn = (command, args, options) => {
  const from = performance.now()
  const child = spawn(command, args, options)
  const program = basename([command, ...(args ?? [])].findLast(word => /\.(js|ts|mjs)$/.test(word)) ?? command)
  const kind = kinds[program] ??= { count: 0, inParent: 0, lived: 0 }
  kind.count++
  kind.inParent += performance.now() - from
  child.once('exit', () => { kind.lived += performance.now() - from })
  return child
}
syncBuiltinESMExports()
process.on('exit', () => {
  if (!process.argv[1]?.endsWith('.test.ts')) return
  const fields = readFileSync('/proc/self/stat', 'utf8').split(') ')[1].split(' ').map(Number)
  const own = process.cpuUsage()
  appendFileSync('/tmp/spent.jsonl', JSON.stringify({ file: process.argv[1].split('/src/')[1], own: (own.user + own.system) / 1e6, children: (fields[13] + fields[14]) / 100, wall: performance.now() / 1000, kinds }) + '\n')
})
