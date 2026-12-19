import { appendFileSync, writeFileSync } from 'node:fs'
import { LANES, OPT_IN_LANES } from './changes.mjs'
import { RUN_FILE, SHAKY_DIR, changedFiles, judge, readShaky, runRecord, shakyAnnotation, shakyReport } from './shaky.mjs'

export const JOBS = ['changes', 'comments', 'title', 'pr-body', 'storybook', ...LANES, ...OPT_IN_LANES]
export const envName = job => `RESULT_${job.toUpperCase().replaceAll('-', '_')}`
const laneList = text => {
  try {
    return JSON.parse(text ?? '').lanes
  } catch {
    return null
  }
}
const READ = 'Read the failing lines with: node ci/dev.mjs land --status'

export function verdict(env, shaky = { error: null, notes: [] }) {
  const { table, error } = jobVerdict(env)
  return { table, error: error ?? shaky.error, notes: shaky.notes }
}

function jobVerdict(env) {
  const results = Object.fromEntries(JOBS.map(job => [job, env[envName(job)] ?? '']))
  const missing = JOBS.filter(job => !results[job])
  const table = JOBS.map(job => `${job}: ${results[job] || 'not passed to the ci job'}`)
  if (missing.length) return { table, error: `The ci job gets no result for ${missing.join(', ')}. Add ${missing.map(envName).join(', ')} to its env in .github/workflows/ci.yml.` }
  if (results.changes !== 'success') return { table, error: 'The change map failed, so no lane ran.' }
  const lanes = laneList(env.LANES)
  if (!Array.isArray(lanes)) return { table, error: `The change map printed no valid lane list: '${env.LANES ?? ''}'` }
  const bad = JOBS.filter(job => results[job] === 'failure' || results[job] === 'cancelled')
  if (bad.length) return { table, error: `Failed: ${bad.join(', ')}. ${READ}` }
  const unknown = lanes.find(lane => !JOBS.includes(lane))
  if (unknown) return { table, error: `Lane ${unknown} was selected but no ci job runs it.` }
  const unfinished = lanes.find(lane => results[lane] !== 'success')
  if (unfinished) return { table, error: `Lane ${unfinished} was selected but ended as ${results[unfinished]}.` }
  return { table, error: null }
}

if (import.meta.main) {
  const records = readShaky(SHAKY_DIR)
  const judged = judge(records, { event: process.env.GITHUB_EVENT_NAME, changed: records.length ? changedFiles(process.env) : [] })
  if (records.length) writeFileSync(RUN_FILE, JSON.stringify(runRecord(process.env, judged)))
  const { table, error, notes } = verdict(process.env, shakyReport(judged))
  for (const note of notes) console.log(shakyAnnotation(note))
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, [...table, ...(notes.length ? ['', '### Shaky', '', ...notes.map(note => `- ${note}`)] : [])].join('\n') + '\n')
  if (error) {
    console.log(`::error::${error}`)
    process.exit(1)
  }
  console.log('Every selected lane passed.')
}
