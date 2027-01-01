import type { SessionRun, WaitingItem } from '../../../../shared/index.ts'
import { isLive } from '../../lib/agent/agentSession.ts'

type Pending = { requestId: string; run: Promise<string | undefined> }
type Stop = { run?: string; requestId?: string; done: Promise<void> }
const stops = new Map<string, Stop>()

export function stopInChat(session: string, work: string | Pending, stop: () => Promise<unknown>): Promise<void> {
  const done = stop().then(() => {})
  const entry: Stop = {
    ...(typeof work === 'string' ? { run: work } : { requestId: work.requestId }),
    done: done.catch(() => {
      if (stops.get(session) === entry) stops.delete(session)
    }),
  }
  stops.set(session, entry)
  if (typeof work !== 'string') void work.run.then(id => { if (id) entry.run = id })
  return done
}

export function forgetStop(session: string, requestId: string): void {
  if (stops.get(session)?.requestId === requestId) stops.delete(session)
}

export function sentDuring(session: string, run: SessionRun | undefined | null, pending: Pending | null) {
  const stop = stops.get(session)
  if (stop) {
    const sameRequest = stop.requestId && stop.requestId === (pending?.requestId ?? run?.requestId)
    if (sameRequest || (!pending && run && stop.run === run.id)) return { after: stop.done }
    stops.delete(session)
  }
  return { flight: pending?.run, duringRun: run && isLive(run) && run.state !== 'stopping' ? run.id : undefined }
}

const PAUSES: Record<string, string> = {
  earlier_refused: 'Waits, because a message before it wasn’t sent.',
  away: 'Waits, because more than an hour passed.',
  late_report: 'Waits, because the computer reported back late.',
}

export function paused({ reason }: WaitingItem, run: SessionRun | undefined | null, announce = 0) {
  if (reason === 'stopped') {
    const subject = announce > 1 ? 'Your messages were paused' : announce === 1 ? 'Your message was paused' : 'Paused'
    const why = `${subject} when you stopped Legan.`
    if (run?.state === 'waiting_input') return { text: `${why} Answer the question first.`, canSend: false }
    const send = announce > 1 ? 'Select Send on a message' : 'Select Send'
    return { text: `${why} ${send} to ${isLive(run) ? 'put it in line' : 'start it'}.`, canSend: true }
  }
  const why = PAUSES[reason ?? '']
  if (run?.state === 'waiting_input') return { text: (why ? why + ' ' : '') + 'Answer the question first.', canSend: false }
  const next = reason === 'away' || reason === 'late_report' ? isLive(run) ? ' Press Send to put it in line.' : ' Press Send to start it.' : ''
  return { text: (why ?? 'Waits for you to press Send.') + next, canSend: true }
}
