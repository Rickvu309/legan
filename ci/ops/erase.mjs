import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { chmod, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { erasedPath, noteErased, readErased } from './data/erased.mjs'
import { MINUTE, failure, railway, sshArgs } from './data/railway.mjs'
import { backupsFolder, guarded } from './data/report.mjs'
import { withoutSecrets } from './data/said.mjs'

export const summary = 'erase <account id>: count what one account has, rehearse its erase on a restored copy, erase it, or erase again after a restore'

const ACCOUNT = /^acct_[0-9A-HJKMNP-TV-Z]{26}$/
const REHEARSAL_HOURS = 24
const FRESH_COPY = 'Take a fresh copy first: node ci/ops.mjs backup db'
const dumpedAt = dump => Date.parse(dump.replace(/^legan-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z\.dump$/, '$1-$2-$3T$4:$5:$6Z'))
const isOld = time => !(Date.now() - time <= REHEARSAL_HOURS * 60 * MINUTE)
const nextStep = () => `On ${new Date(Date.now() + 24 * 60 * MINUTE).toISOString().slice(0, 10)}, run node ci/ops.mjs erase --again: it must find 0 rows.`
const REHEARSAL = readFileSync(join(import.meta.dirname, '../../.railway/pg-erase-rehearsal.sh'), 'utf8')
const OPTIONS = {
  rehearse: { type: 'boolean' },
  confirm: { type: 'string' },
  again: { type: 'boolean' },
  out: { type: 'string' },
  service: { type: 'string', default: 'api' },
  database: { type: 'string', default: 'postgres' },
  json: { type: 'boolean' },
}

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true })
  } catch (error) {
    io.err(error.message)
    return usage(io)
  }
  const { values, positionals } = parsed
  const [account] = positionals
  const asked = [values.rehearse, values.confirm !== undefined, values.again].filter(Boolean).length
  if (asked > 1 || positionals.length !== (values.again ? 0 : 1)) return usage(io)
  if (account !== undefined && !ACCOUNT.test(account)) {
    io.err('That is not an account id. It starts with acct_ and 26 letters and numbers follow.')
    return 2
  }
  return guarded(io, values.json, async report => {
    const out = backupsFolder(io, values.out)
    await mkdir(out, { recursive: true, mode: 0o700 })
    await chmod(out, 0o700)
    const work = { report, env: io.env, out, values }
    if (values.again) return again(work)
    if (values.rehearse) return rehearse(work, account)
    if (values.confirm !== undefined) return erase(work, account)
    return count(work, account)
  })
}

function usage(io) {
  io.err('Usage: node ci/ops.mjs erase <account id> [--json]                      count, change nothing')
  io.err('       node ci/ops.mjs erase <account id> --rehearse                    erase it in a restored copy')
  io.err('       node ci/ops.mjs erase <account id> --confirm <sign-in address>   erase it for good')
  io.err('       node ci/ops.mjs erase --again                                    after a restore: erase every listed account again')
  return 2
}

async function onServer({ report, env, values }, mode, account, hash = '') {
  const script = `cd /app && node src/erase.ts ${[mode, account, hash].filter(Boolean).join(' ')}\n`
  const result = await railway(sshArgs(values.service, script), { env, timeoutMs: 15 * MINUTE })
  const { answer, notes, step, deployment, rest } = heard(result.stdout)
  for (const note of notes) report.step('not done', mode, note)
  if (answer && answer.outcome !== 'failed') return answer
  const at = step ? `while ${step}: ` : answer ? '' : 'before the server began: '
  const why = answer
    ? withoutSecrets(answer.message ?? '') || 'the server gave no reason'
    : `${failure(`railway ssh --service ${values.service}`, { ...result, stdout: rest }, 15)}. ${await whatHappened({ env, values }, deployment)}`
  report.step('failed', mode, `${mode === 'again' ? `${account}, ` : ''}${at}${why}`)
  return null
}

function heard(stdout) {
  const told = { answer: null, notes: [], step: null, deployment: null, rest: '' }
  for (const line of stdout.split('\n')) {
    const [, kind, text] = /^erase(-note|-step|-on)? (["{].*)$/.exec(line.trim()) ?? []
    const value = text && parsed(text)
    if (!text) told.rest += `${line}\n`
    else if (!value) continue
    else if (kind === '-note') told.notes.push(value)
    else if (kind === '-step') told.step = value
    else if (kind === '-on') told.deployment = value
    else told.answer = value
  }
  return told
}

function parsed(text) {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

async function whatHappened({ env, values }, before) {
  const asked = before && (await railway(sshArgs(values.service, 'echo "deployment ${RAILWAY_DEPLOYMENT_ID:-}"\n'), { env, timeoutMs: MINUTE }))
  const now = asked && /^deployment (\S+)$/m.exec(asked.stdout)?.[1]
  if (!now) return 'A deploy at that moment can do this, but nothing here proves it.'
  return now === before ? 'The server is still the same one, so no deploy replaced it.' : 'The server was replaced by a deploy while the command ran.'
}

const sumOf = (counts = {}) => Object.values(counts).reduce((sum, n) => sum + n, 0)
const alsoEmptied = ({ emptied }) => (sumOf(emptied) ? ` ${sumOf(emptied)} more rows stay and no longer name it.` : '')
const partsOf = ({ rows, rawMails, emptied }) => ({ rows, rawMails, ...(emptied && { emptied }) })

function sayFound(report, { rows, rawMails, emptied = {} }) {
  for (const [table, n] of Object.entries(rows).sort(([a], [b]) => a.localeCompare(b))) report.step('found', table, `${n} row${n === 1 ? '' : 's'}`)
  report.step('found', 'raw mail', `${rawMails} file${rawMails === 1 ? '' : 's'}`)
  for (const [table, n] of Object.entries(emptied).sort(([a], [b]) => a.localeCompare(b))) report.step('found', table, `${n} row${n === 1 ? '' : 's'} to empty`)
  return sumOf(rows)
}

async function count(work, account) {
  const answer = await onServer(work, 'count', account)
  if (!answer) return work.report.finish(1, 'Nothing was counted. It is safe to run again.')
  if (answer.outcome === 'no_account') return work.report.finish(1, `Nothing in the live database belongs to ${account}.`)
  const total = sayFound(work.report, answer)
  return work.report.finish(0, `${account} has ${total} rows in ${Object.keys(answer.rows).length} tables.${sumOf(answer.emptied) ? ` ${sumOf(answer.emptied)} more rows name it and would stay.` : ''} Nothing was changed.`, partsOf(answer))
}

async function rehearse(work, account) {
  const { report, env, out, values } = work
  const scratch = step => railway(sshArgs(values.database, REHEARSAL, [step]), { env, timeoutMs: 15 * MINUTE })
  let answer = null
  let dump
  try {
    const opened = await scratch('open')
    dump = /^rehearsal open (\S+)$/m.exec(opened.stdout)?.[1]
    if (opened.code !== 0 || opened.timedOut || !dump) {
      report.step('failed', 'restore', failure(`railway ssh --service ${values.database}`, opened, 15))
      return report.finish(1, 'No rehearsal: the newest dump did not restore. The live account was not touched. It is safe to run again.')
    }
    report.step('ok', 'restore', `${dump} into a scratch database`)
    if (isOld(dumpedAt(dump))) return report.finish(1, `${dump} is older than ${REHEARSAL_HOURS} hours. ${FRESH_COPY}`)
    answer = await onServer(work, 'rehearse', account)
  } finally {
    const closed = await scratch('close')
    if (closed.code !== 0) report.step('failed', 'clean up', `${failure(`railway ssh --service ${values.database}`, closed, 15)}. The scratch database legan_erase_rehearsal may still be there, with a copy of all data. Run a rehearsal again: it replaces the copy and drops it.`)
  }
  if (!answer) return report.finish(1, 'The rehearsal failed. The live account was not touched. It is safe to run again.')
  if (answer.outcome === 'no_account') return report.finish(1, `${dump} does not hold ${account}. ${FRESH_COPY}`)
  const total = sayFound(report, answer)
  await noteErased(out, account, { rehearsedAt: new Date().toISOString() })
  return report.finish(0, `rehearsal ok: ${total} rows of ${account} erased in the copy, every other account kept its rows.${alsoEmptied(answer)} The live account was not touched.`, partsOf(answer))
}

async function erase(work, account) {
  const { report, out, values } = work
  const { rehearsedAt, startedAt, erasedAt } = (await readErased(out))[account] ?? {}
  if (startedAt && !erasedAt) return finish(work, account, 'again')
  if (isOld(Date.parse(rehearsedAt))) {
    return report.finish(2, `Rehearse it first: node ci/ops.mjs erase ${account} --rehearse. A rehearsal counts for ${REHEARSAL_HOURS} hours.`)
  }
  const hash = createHash('sha256').update(values.confirm.trim().normalize('NFC').toLowerCase()).digest('hex')
  return finish(work, account, 'erase', hash)
}

const refused = (report, account, outcome) =>
  outcome === 'wrong_address'
    ? report.finish(2, `Refused: ${account} does not sign in with that address. Nothing was erased.`)
    : report.finish(1, `Nothing in the live database belongs to ${account}.`)

async function finish(work, account, mode, hash) {
  const { report, out } = work
  if (mode === 'erase') {
    const checked = await onServer(work, 'confirm', account, hash)
    if (!checked) return report.finish(1, 'Nothing was erased. It is safe to run again.')
    if (checked.outcome !== 'confirmed') return refused(report, account, checked.outcome)
  }
  await noteErased(out, account, { startedAt: new Date().toISOString(), erasedAt: undefined })
  const answer = await onServer(work, mode, account, hash)
  if (answer?.outcome === 'wrong_address' || answer?.outcome === 'no_account') {
    await noteErased(out, account, { startedAt: undefined })
    return refused(report, account, answer.outcome)
  }
  if (answer?.outcome !== 'erased') return report.finish(1, `${account} may be half erased. Run the same command again: it is safe and goes on from there.`)
  await noteErased(out, account, { erasedAt: new Date().toISOString() })
  const total = sayFound(report, answer)
  return report.finish(0, `${account} is erased: ${total} rows and ${answer.rawMails} raw mail files.${alsoEmptied(answer)} ${nextStep()}`, partsOf(answer))
}

async function again(work) {
  const { report, out } = work
  if (!existsSync(erasedPath(out))) return report.finish(1, `No list of erased accounts at ${erasedPath(out)}. Pass its folder with --out, or erase each account again by its id.`)
  const listed = Object.entries(await readErased(out)).filter(([, { startedAt }]) => startedAt).map(([account]) => account)
  let failed = 0
  let rows = 0
  const emptied = {}
  for (const account of listed) {
    const { erasedAt } = (await readErased(out))[account]
    const answer = await onServer(work, 'again', account)
    if (answer?.outcome !== 'erased') {
      failed++
      continue
    }
    const n = sumOf(answer.rows)
    const more = sumOf(answer.emptied)
    for (const [table, count] of Object.entries(answer.emptied ?? {})) emptied[table] = (emptied[table] ?? 0) + count
    if (!erasedAt || n || more || answer.rawMails) await noteErased(out, account, { erasedAt: new Date().toISOString() })
    rows += n
    report.step('ok', 'again', `${account}: ${n} rows, ${answer.rawMails} raw mail files${more ? `, ${more} rows emptied` : ''}`)
  }
  const more = sumOf(emptied)
  const extra = more ? { emptied } : {}
  if (failed) return report.finish(1, `${failed} of ${listed.length} erased accounts could not be erased again. Run the same command once more: it is safe.`, extra)
  return report.finish(0, `${listed.length} erased account${listed.length === 1 ? '' : 's'} checked, ${rows} rows found and deleted${more ? `, ${more} rows emptied` : ''}.${rows || more ? ` ${nextStep()}` : ''}`, extra)
}
