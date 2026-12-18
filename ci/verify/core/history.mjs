import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const TERMINAL = ['done', 'failed', 'stopped', 'waiting_input', 'lost']
export const EXPECTS = ['done', 'failed', 'stopped', 'waiting_input', 'lost']

export const kindsOnly = event => ({ seq: event.seq, type: event.type, ...(event.at ? { at: event.at } : {}) })

export function sequenceProblems(events) {
  const seen = new Map()
  for (const event of events) seen.set(event.seq, (seen.get(event.seq) ?? 0) + 1)
  const duplicates = [...seen].filter(([, n]) => n > 1).map(([seq]) => seq)
  const max = Math.max(0, ...seen.keys())
  const missing = []
  for (let seq = 1; seq <= max; seq++) if (!seen.has(seq)) missing.push(seq)
  const unordered = events.findIndex((event, i) => i > 0 && event.seq <= events[i - 1].seq)
  return { duplicates, missing, unordered: unordered === -1 ? null : events[unordered].seq }
}

const check = (name, ok, detail = '') => ({ name, ok: Boolean(ok), ...(detail ? { detail } : {}) })

export function checkHistory(events, run = {}) {
  const { duplicates, missing, unordered } = sequenceProblems(events)
  const problems = [
    duplicates.length && `duplicate seq ${duplicates.join(', ')}`,
    missing.length && `missing seq ${missing.join(', ')}`,
    unordered !== null && `seq ${unordered} out of order`,
    !events.length && 'no events',
  ].filter(Boolean)
  const checks = [check('sequence numbers are contiguous and unique', !problems.length, problems.join('; ') || `1..${events.length}`)]
  if (run.expect) checks.push(check(`the run ended ${run.expect}`, run.state === run.expect, `state ${run.state ?? 'unknown'}${run.reason ? `, reason ${run.reason}` : ''}`))
  for (const file of run.wantFiles ?? []) checks.push(check(`file ${file} is present`, (run.files ?? []).includes(file), (run.files ?? []).join(', ') || 'no files'))
  const started = events.filter(e => e.type === 'started').length
  const local = typeof run.agentStarts === 'number' ? `, the stand-in logged ${run.agentStarts}` : ''
  checks.push(check('the agent started once', started === 1 && (run.agentStarts ?? 1) === 1, `${started} started event${started === 1 ? '' : 's'}${local}`))
  return checks
}

export function saveHistory(dir, events, run) {
  writeFileSync(join(dir, 'history.jsonl'), events.map(e => JSON.stringify(kindsOnly(e))).join('\n') + (events.length ? '\n' : ''))
  writeFileSync(join(dir, 'run.json'), JSON.stringify(run, null, 2) + '\n')
}

export function loadHistory(file) {
  if (!existsSync(file)) throw new Error(`no history at ${file}`)
  const events = readFileSync(file, 'utf8').split('\n').filter(l => l.trim()).map((line, i) => {
    try {
      return JSON.parse(line)
    } catch {
      throw new Error(`${file} line ${i + 1} is not JSON`)
    }
  })
  const beside = join(file, '..', 'run.json')
  return { events, run: existsSync(beside) ? JSON.parse(readFileSync(beside, 'utf8')) : {} }
}
