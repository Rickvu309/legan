import type { SessionRun, WaitingItem } from '../../../../shared/index.ts'
import { isLive } from '../../lib/agent/agentSession.ts'

const stops = new Map<string, { run: string; done: Promise<void> }>()

export function stopInChat(session: string, run: string, stop: () => Promise<unknown>): Promise<void> {
  const done = stop().then(() => {}, error => {
    if (stops.get(session)?.run === run) stops.delete(session)
    throw error
  })
  stops.set(session, { run, done })
  return done
}

export function sentDuring(session: string, run: SessionRun | undefined | null) {
  const stop = stops.get(session)
  if (run && stop?.run === run.id) return { after: stop.done }
  if (stop) stops.delete(session)
  return run && isLive(run) && run.state !== 'stopping' ? { duringRun: run.id } : {}
}

const PAUSES: Record<string, string> = {
  stopped: 'Waits, because you stopped Legan.',
  earlier_refused: 'Waits, because a message before it wasn’t sent.',
  away: 'Waits, because more than an hour passed. Press Send to start it.',
  late_report: 'Waits, because the computer reported back late. Press Send to start it.',
}

export function paused({ reason }: WaitingItem, question: boolean) {
  const why = PAUSES[reason ?? ''] ?? 'Waits for you to press Send.'
  return { text: question ? why + ' Answer the question first.' : why, canSend: !question }
}
