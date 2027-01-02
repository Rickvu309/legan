import { createHash } from 'node:crypto'
import { z } from 'zod'
import { HttpError, type AccountId, type MachineId, type Tx } from '../../platform/index.ts'
import type { CheckTry } from '../../../../shared/index.ts'
import type { RunView } from '../runs/index.ts'
import { keyOf, type Builder } from './actor.ts'
import { recordId, requestId } from './content.ts'
import type { Factory, Lane, WithActions } from './context.ts'
import { requireOn } from './switch.ts'

export const tryInput = z.object({ requestId, machine: recordId, repository: z.string().min(1).max(200) })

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

const saved = async ({ records }: Pick<Factory, 'records'>, tx: Tx, accountId: AccountId, id: string): Promise<CheckTry | null> => {
  const found = await records.get(accountId, 'checkTries', id, { tx })
  return found?.data && !found.deleted ? { ...found.data, id } : null
}

export async function tryChecksIn(factory: Factory, tx: Tx, by: Builder, { machine: asked, repository, requestId: request }: z.output<typeof tryInput>): Promise<CheckTry> {
  const { records, machines, runs, store, buildGate } = factory
  const { workspace: accountId, person } = by
  await requireOn(buildGate, tx, accountId)
  await by.mayBuild?.(tx, { order: null, project: null, repository })
  const { machine } = await machines.followed(tx, accountId, person, { machine: asked })
  const entry = await machines.get(accountId, machine as MachineId, tx)
  const id = tryId(machine, repository, entry?.owner === person ? undefined : person)
  const last = await saved(factory, tx, accountId, id)
  if (last?.state === 'running') return last
  const block = await machines.checksBlock(tx, accountId, person, { machine, repository })
  if (block) throw new HttpError(409, block.reason, block.text)
  const computer = await records.get(accountId, 'computers', machine, { tx })
  if (!computer?.data?.repos?.find(repo => repo.key === repository)?.checks.length) throw new HttpError(409, 'no_checks', `${repository} has no checks on this computer. Add one there with legan repo add . --check "<command>".`)
  const started = await runs.start(accountId, {
    startedBy: person,
    sessionId: id, requestId: keyOf(by, `try:${id}:${request}`), message: 'Try the checks', machineId: machine as MachineId,
    work: { action: 'checks', order: null, key: null, attempt: null, repository, commit: null, install: true, online: true },
  }, { tx })
  const tried: CheckTry = { id, machine, repository, run: started.id, at: started.createdAt, ...triedOf(started) }
  await store.put(tx, accountId, 'checkTries', id, tried)
  return tried
}

export function createTries(factory: WithActions): Lane {
  const { requireReader, platform, store, actions: { builds } } = factory

  return {
    async changed(accountId, run) {
      if (run.work?.action !== 'checks' || run.work.order !== null) return
      await platform.db.tx(async tx => {
        await store.lock(tx, accountId)
        const tried = await saved(factory, tx, accountId, run.sessionId)
        if (tried?.run !== run.id) return
        const outcome = triedOf(run)
        if (outcome.state === 'running' && tried.state === 'running') return
        await store.put(tx, accountId, 'checkTries', tried.id, { ...tried, ...outcome, at: run.endedAt ?? run.lostAt ?? run.createdAt })
      })
    },
    routes(app) {
      app.post('/factory/checks', async c => {
        return c.json({ tried: (await builds.tryChecks(await requireReader(c), await c.req.json())).tried })
      })
    },
  }
}
