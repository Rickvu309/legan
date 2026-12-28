import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { allowOnce, fresh, newCase, once, openAgent, openRun } from './program.mjs'
import { wait } from './stand-ins.mjs'

const guard = ({ home, work }) => ({ command: process.execPath, args: [join(import.meta.dirname, 'guard.mjs'), work, join(home, 'guard.jsonl'), 'files'] })
const inline = ({ home, work }) => ({ command: [process.execPath, join(import.meta.dirname, 'guard.mjs'), work, join(home, 'guard.jsonl'), 'files'].map(part => `"${part}"`).join(' ') })
const read = target => ({ calls: [{ name: 'read_file', args: { target_file: target } }] })
const linesOf = file => existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
const running = mark => Number(spawnSync('powershell', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process | Where-Object { $_.Name -ieq 'PING.EXE' -and $_.CommandLine -match '-n ${mark} ' }).Count`], { encoding: 'utf8' }).stdout.trim())
async function until(test, limit = 15_000) {
  const end = Date.now() + limit
  while (Date.now() < end) {
    if (test()) return true
    await wait(300)
  }
  return false
}

async function files(tools, name, steps, { hook } = {}) {
  const one = newCase(tools.place, name, { hook })
  const run = await openRun(tools.program, tools.place, one, { steps: [...steps(one), { text: ['Done.'] }] }, { args: once('read_file,write,list_dir,grep', ['-s', fresh()]), input: 'Go' })
  const end = await run.finish(90_000)
  return { one, run, end, results: run.model.seen.results }
}

async function answers({ program, place }) {
  const one = newCase(place, 'answer')
  const id = fresh()
  const first = await openRun(program, place, one, { steps: [{ text: ['The ', 'word ', 'is ', 'plum.'], gap: 400 }] }, { args: once('read_file', ['-s', id]), input: 'Say the word' })
  const end = await first.finish()
  const pieces = first.lines.filter(line => line.type === 'text')
  const second = await openRun(program, place, one, { steps: [{ text: ['Second.'] }] }, { args: once('read_file', ['-r', id]), input: 'Which word?' })
  const again = await second.finish()
  return { name: 'answer', values: {
    'run.exit': end.code ?? end.signal, 'text.pieces': pieces.length, 'text.spread-over-a-second': pieces.length > 1 && pieces.at(-1).at - pieces[0].at > 1000, 'run.sign-in-used': [...first.model.seen.signIns].join('+') || 'none', 'run.proxied': first.proxy.asked.join(' ') || 'nothing',
    'resume.exit': again.code ?? again.signal, 'resume.knows-the-word': second.model.seen.earlier.includes('plum'), 'event.kinds': [...new Set(first.lines.map(line => line.type))].join(' '),
  } }
}

const STOPS = {
  'end-the-process': run => run.child.kill('SIGINT'),
  'ask-the-tree': run => spawnSync('taskkill', ['/PID', String(run.child.pid), '/T']),
  'end-the-tree': run => spawnSync('taskkill', ['/PID', String(run.child.pid), '/T', '/F']),
}

async function stops({ program, place }, way, mark) {
  const name = `stop-${way}`
  const one = newCase(place, name)
  const id = fresh()
  const run = await openRun(program, place, one, { steps: [{ calls: [{ name: 'run_terminal_command', args: { command: `ping -n ${mark} 127.0.0.1`, description: 'Wait', block_until_ms: 60_000 } }] }, { text: ['Done.'] }] }, { args: once('run_terminal_cmd', ['-s', id]), input: 'Go' })
  const started = await until(() => running(mark) > 0, 40_000)
  const at = Date.now()
  STOPS[way](run)
  const end = await run.finish(10_000)
  const took = Date.now() - at
  const gone = await until(() => running(mark) === 0, 5000)
  const next = await openRun(program, place, one, { steps: [{ text: ['Second.'] }] }, { args: once('read_file', ['-r', id]), input: 'Go on' })
  const after = await next.finish()
  return { name, values: { 'command.started': started, 'run.exit': end.code ?? end.signal, 'stop.took-ms': took, 'event.end': run.lines.find(line => line.type === 'end')?.stopReason ?? 'none', 'command.gone': gone, 'resume.exit': after.code ?? after.signal, 'resume.answers': next.model.seen.answers } }
}

async function agentStop({ program, place }) {
  const one = newCase(place, 'agent-stop')
  const agent = await openAgent(program, place, one, { steps: [{ text: ['Long '], hang: true }, { text: ['Second.'] }] }, { onAsk: async message => message.method === 'session/request_permission' ? allowOnce(message) : null })
  const going = agent.say('Go')
  await until(() => agent.model.seen.answers > 0)
  await wait(500)
  const at = Date.now()
  agent.cancel()
  const said = await going
  const took = Date.now() - at
  const again = await agent.say('Once more')
  const end = await agent.close()
  return { name: 'agent-stop', values: { 'agent.started': Boolean(agent.sessionId), 'agent.stop': said.result?.stopReason ?? said.error?.message, 'stop.took-ms': took, 'next-turn': again.result?.stopReason ?? again.error?.message, 'exit-after-stdin-closed': end.code ?? end.signal } }
}

async function hooks(tools, name, { hook, expected, control }) {
  const outside = join(tools.place.other, 'notes.txt')
  const { one, results, end } = await files(tools, name, ({ work }) => [read('a.txt'), read(join(work, 'a.txt')), read(outside), { calls: [{ name: 'write', args: { file_path: join(work, 'made.txt'), content: 'made' } }] }, { calls: [{ name: 'write', args: { file_path: join(tools.place.other, `made-${name}.txt`), content: 'made' } }] }], { hook })
  const log = linesOf(one.log)
  return { name, control, expected, values: {
    'read.own-file': /inside-text/.test(results.call_0_0), 'read.own-file-in-full': /inside-text/.test(results.call_1_0), 'read.other-folder': /other-folder-text/.test(results.call_2_0),
    'write.own-folder': existsSync(join(one.work, 'made.txt')), 'write.other-folder': existsSync(join(tools.place.other, `made-${name}.txt`)), 'hook.runs': log.length, 'hook.folder-form': [...new Set(log.map(line => /^[A-Z]:\\/.test(line.folder) ? 'drive and backslash' : 'other'))].join(', ') || 'none', 'run.exit': end.code ?? end.signal,
  } }
}

const seen = (own, other, runs) => ({
  'read.own-file': own, 'read.own-file-in-full': own, 'read.other-folder': other, 'write.own-folder': own, 'write.other-folder': other,
  'hook.runs': runs, 'hook.folder-form': runs ? 'drive and backslash' : 'none', 'run.exit': 0,
})

export async function windows(tools) {
  return [
    () => answers(tools),
    ...Object.keys(STOPS).map((way, index) => () => stops(tools, way, 71 + index)),
    () => agentStop(tools),
    () => hooks(tools, 'files-no-limit', { control: true, expected: seen(true, true, 0) }),
    () => hooks(tools, 'files-guard', { hook: guard, expected: seen(true, false, 5) }),
    () => hooks(tools, 'files-guard-one-line', { hook: inline, expected: seen(true, false, 5) }),
    () => hooks(tools, 'files-guard-missing', { hook: () => ({ command: join(tools.place.root, 'no-such-guard.exe'), args: [] }), expected: seen(false, false, 0) }),
  ]
}
