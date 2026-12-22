import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { openLedger, writeWhole } from './ledger.mjs'
import { allowance, noticeOf, plan, record } from './nightly.mjs'

export function stateIn(dir, first = () => ({ last: {}, rows: [] })) {
  const path = join(dir, 'state.json')
  return {
    read: () => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : first()),
    write: state => writeWhole(path, JSON.stringify(state, null, 2)),
  }
}

export async function flush({ dir, store, send, say }) {
  const state = store.read()
  const outbox = join(dir, 'outbox')
  for (const notice of [...(state.notices ?? [])]) {
    const file = join(outbox, `${notice.name}.md`)
    let done = Boolean(notice.kept) && !existsSync(file)
    if (!done && send) {
      done = await send(notice).then(() => true, error => {
        say(error.message)
        return false
      })
      if (done) rmSync(file, { force: true })
    }
    if (done) state.notices = state.notices.filter(n => n !== notice)
    else {
      mkdirSync(outbox, { recursive: true })
      writeWhole(file, `${notice.body}\n`)
      notice.kept = true
      say(`comment waits in the outbox as ${notice.name}.md; delete the file once it is posted`)
    }
    store.write(state)
  }
}

export async function runNight({ dir, store, all, commit, changed, now = () => new Date(), ready, work, judge, send = null, say }) {
  await flush({ dir, store, send, say })
  let state = store.read()
  if (!state.session) {
    const at = now().toISOString()
    const next = plan(state, { now: Date.parse(at), all, changed })
    say(`${next.kind}: ${next.reason}${next.tasks.length ? ` (${next.tasks.join(', ')})` : ''}`)
    if (next.kind === 'skip') return
    if (!(await ready())) return say('skipped: the machine stayed busy')
    const folder = join(dir, 'runs', `${at.replace(/[:.]/g, '-').slice(0, 19)}-${next.kind}`)
    mkdirSync(folder, { recursive: true })
    state = { ...state, session: { at, kind: next.kind, group: next.group, tasks: next.tasks, commit, dir: folder } }
    store.write(state)
  } else say(`going on with the ${state.session.kind} run of ${state.session.at}, which did not finish`)
  const { session } = state
  const ledger = openLedger(join(session.dir, 'ledger.json'), allowance(state, session.kind))
  const results = await work(session, ledger)
  const outcome = await judge(session, results, ledger, state)
  const next = record(state, { session, spent: ledger.spent(), ...outcome })
  next.notices = [...(state.notices ?? []).filter(n => n.name !== 'table'), ...outcome.notices, noticeOf.table(next.rows)]
  store.write(next)
  await flush({ dir, store, send, say })
}
