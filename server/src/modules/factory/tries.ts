import { createHash } from 'node:crypto'
import { z } from 'zod'
import { HttpError, type AccountId, type MachineId, type Tx } from '../../platform/index.ts'
import type { CheckTry } from '../../../../shared/index.ts'
import type { RunView } from '../runs/index.ts'
import { notFound } from './access.ts'
import { recordId, requestId } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { requireOn } from './switch.ts'

const askBody = z.object({ requestId, machine: recordId, repository: z.string().min(1).max(200) })
const resultPlace = z.object({ machine: recordId })

const LIVE: ReadonlySet<RunView['state']> = new Set(['queued', 'running', 'stopping'])

const tryId = (machine: string, repository: string, person?: AccountId): string => `try-${createHash('sha256').update(JSON.stringify(person ? [machine, repository, person] : [machine, repository])).digest('hex').slice(0, 24)}`

type Outcome = Pick<CheckTry, 'state' | 'reason' | 'error' | 'commit' | 'branch' | 'install' | 'checks'>

const NOTHING = { reason: null, error: null, commit: null, install: null, checks: [] }

export function triedOf({ state, checked, reason, error }: Pick<RunView, 'state' | 'checked' | 'reason' | 'error'>): Outcome {
  if (LIVE.has(state)) return { ...NOTHING, state: 'running' }
  if (state === 'done' && checked) return { ...NOTHING, state: 'done', ...checked }
  if (state === 'lost') return { ...NOTHING, state: 'failed', reason: 'machine_offline', error: 'Legan lost contact with the computer while it ran the checks. Try again.' }
  return { ...NOTHING, state: 'failed', reason: reason ?? (state === 'stopped' ? 'stopped' : null), error: error ?? (state === 'stopped' ? 'The checks were stopped.' : 'The checks didn’t finish.') }
}

export function createTries({ requireReader, platform, records, machines, runs, store, buildGate }: Factory): Lane {
  const saved = async (tx: Tx, accountId: AccountId, id: string): Promise<CheckTry | null> => {
    const found = await records.get(accountId, 'checkTries', id, { tx })
    return found?.data && !found.deleted ? { ...found.data, id } : null
  }

  const start = async (tx: Tx, accountId: AccountId, person: AccountId, { machine: asked, repository, requestId: request }: z.output<typeof askBody>): Promise<CheckTry> => {
    await requireOn(buildGate, tx, accountId)
    const { machine } = await machines.followed(tx, accountId, person, { machine: asked })
    const entry = await machines.get(accountId, machine as MachineId, tx)
    const id = tryId(machine, repository, entry?.owner === person ? undefined : person)
    const last = await saved(tx, accountId, id)
    if (last?.state === 'running') return last
    const block = await machines.checksBlock(tx, accountId, person, { machine, repository })
    if (block) throw new HttpError(409, block.reason, block.text)
    const computer = await records.get(accountId, 'computers', machine, { tx })
    if (!computer?.data?.repos?.find(repo => repo.key === repository)?.checks.length) throw new HttpError(409, 'no_checks', `${repository} has no checks on this computer. Add one there with legan repo add . --check "<command>".`)
    const started = await runs.start(accountId, {
      startedBy: person,
      sessionId: id, requestId: `try:${id}:${request}`, message: 'Try the checks', machineId: machine as MachineId,
      work: { action: 'checks', order: null, key: null, attempt: null, repository, commit: null, install: true, online: true },
    }, { tx })
    const tried: CheckTry = { id, machine, repository, run: started.id, at: started.createdAt, ...triedOf(started) }
    await store.put(tx, accountId, 'checkTries', id, tried)
    return tried
  }

  return {
    async changed(accountId, run) {
      if (run.work?.action !== 'checks' || run.work.order !== null) return
      await platform.db.tx(async tx => {
        await store.lock(tx, accountId)
        const tried = await saved(tx, accountId, run.sessionId)
        if (tried?.run !== run.id) return
        const outcome = triedOf(run)
        if (outcome.state === 'running' && tried.state === 'running') return
        await store.put(tx, accountId, 'checkTries', tried.id, { ...tried, ...outcome, at: run.endedAt ?? run.lostAt ?? run.createdAt })
      })
    },
    routes(app) {
      app.post('/factory/checks', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const asked = askBody.parse(await c.req.json())
        const request = records.replayKey(reader, asked.requestId)
        const requireComputer = async (tx: Tx, id: string) => {
          const { machine } = await machines.followed(tx, accountId, reader.person, { machine: id })
          if (!await machines.usableComputer(tx, accountId, reader.person, machine)) throw new HttpError(409, machines.removed.reason, machines.removed.text)
        }
        return c.json({ tried: await store.onceFor(reader, {
          async resolve(tx) {
            await requireComputer(tx, asked.machine)
            return []
          },
          async replay(tx, response) {
            const prior = resultPlace.safeParse(response)
            if (!prior.success) throw notFound()
            if (prior.data.machine !== asked.machine) await requireComputer(tx, prior.data.machine)
          },
        }, `try:${request}`, tx => start(tx, accountId, reader.person, { ...asked, requestId: request })) })
      })
    },
  }
}
