import { parseArgs } from 'node:util'
import { liveRecords } from './core/signed.mjs'

export const summary = "print ids and chosen fields of one collection from the server copy, as the run's signed-in account sees it"

const USAGE = `Usage: node ci/verify.mjs records <run> <collection> [field,...] [--json]

It reads /api/sync/snapshot with the run's saved session and prints the live records of that collection, such as
records <run> agentRuns, records <run> computers name,status or records <run> documents title,kind. Fields default
to name,title,state,status,kind. Text fields are cut at 80 characters. It never prints the session.`

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: 'boolean' }, help: { type: 'boolean' } } })
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`)
    return 2
  }
  const { values, positionals: [runId, collection, fields] } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  if (!runId || !collection) {
    io.err(USAGE)
    return 2
  }
  try {
    const wanted = (fields ?? 'name,title,state,status,kind').split(',')
    const rows = (await liveRecords(runId, collection)).map(r => Object.fromEntries([['id', r.id], ...wanted.filter(f => r.data?.[f] !== undefined).map(f => [f, typeof r.data[f] === 'string' ? r.data[f].slice(0, 80) : r.data[f]])]))
    io.out(values.json ? JSON.stringify(rows) : JSON.stringify(rows, null, 2))
    return 0
  } catch (error) {
    io.err(error.message)
    return error.code === 2 ? 2 : 1
  }
}
