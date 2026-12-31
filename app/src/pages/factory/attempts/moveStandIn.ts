import type { RunMove, WorkAttempt } from '../../../../../shared/index.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { getState, patch } from '../../../lib/store.ts'
import { nowISO } from '../kit/clock.ts'
import { fleet } from '../kit/fleet.ts'
import { startAttempt } from './standIn.ts'

type Place = { machine: string; account: string; model: string | null }

const HANDS_OVER_MS = 1500
const places = new Map<string, Place>()

const refused = (code: string, message: string) => new ApiError({ code, message, status: 409 })

const attemptOf = (id: string): WorkAttempt => {
  const attempt = getState().workAttempts?.find(one => one.id === id)
  if (!attempt) throw new ApiError({ code: 'not_found', message: 'Nothing is here.', status: 404 })
  return attempt
}

const change = (attempt: WorkAttempt, state: WorkAttempt['state'], moving: RunMove, more: Partial<WorkAttempt> = {}) => {
  patch('agentRuns', attempt.run, { state, stopRequested: state !== 'running', ...(state === 'stopped' && { endedAt: nowISO(), queuedReason: null }) })
  patch('workAttempts', attempt.id, { state, moving, ...more })
}

function finish(id: string, from?: 'unfinished' | 'default_branch'): WorkAttempt {
  const attempt = attemptOf(id)
  const { moving, order } = attempt
  const place = places.get(id) ?? fallback(moving)
  if (!moving || !place) return attempt
  const endedAt = nowISO()
  change(attempt, 'stopped', moving, { endedAt, ...(from === 'unfinished' && { unfinished: { commit: 'd41c7e2b90a', files: 3, until: new Date(Date.parse(endedAt) + 7 * 86_400_000).toISOString() } }) })
  patch('workOrders', order, { stage: 'failed' })
  const next = startAttempt(getState().workOrders!.find(one => one.id === order)!, place, undefined, true, from)
  const { waits: _waits, ...left } = moving
  patch('workAttempts', id, { moving: { ...left, state: 'moved', next: next.run } })
  return attemptOf(id)
}

function fallback(moving: RunMove | undefined): Place | null {
  const account = fleet().accounts.find(one => one.machine === moving?.machine)
  return moving && account ? { machine: moving.machine, account: account.id, model: null } : null
}

export function moveAttempt(id: string, place: Place): WorkAttempt {
  const attempt = attemptOf(id)
  const { computers, accounts, demo } = fleet()
  const to = computers.find(one => one.id === place.machine)
  const account = accounts.find(one => one.id === place.account)
  if (!to || !account) throw refused('machine_revoked', 'The computer or the account you chose isn’t here any more.')
  places.set(id, place)
  const wasQueued = attempt.state === 'queued'
  change(attempt, 'stopping', { state: wasQueued ? 'starting' : 'stopping', machine: to.id, computer: to.name, agent: account.agent })
  if (wasQueued) return finish(id)
  if (demo) setTimeout(() => { if (attemptOf(id).moving?.state === 'stopping') finish(id, 'unfinished') }, HANDS_OVER_MS)
  return attemptOf(id)
}

export function moveFresh(id: string): WorkAttempt {
  if (attemptOf(id).moving?.state !== 'starting') throw refused('too_late', 'This build doesn’t wait to move any more.')
  return finish(id, 'default_branch')
}

export function cancelMove(run: string): void {
  const attempt = getState().workAttempts?.find(one => one.run === run)
  if (attempt?.moving?.state !== 'stopping' || attempt.moving.sent) throw refused('too_late', 'It’s too late to cancel.')
  change(attempt, 'running', { ...attempt.moving, state: 'canceled' })
}
