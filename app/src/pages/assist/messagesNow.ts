import type { AgentSession, NotNow, SessionActivity, SessionRun, WaitingItem } from '../../../../shared/index.ts'
import { isLive, latestRun, runSeconds } from '../../lib/agent/agentSession.ts'
import type { AppState } from '../../lib/store.ts'
import type { Reason } from './threadVoice.ts'
import { takesLine } from './waitingLine.ts'

type Chat = Pick<AgentSession, 'id' | 'runs'> & { line?: WaitingItem[]; mine?: unknown }

type Item = WaitingItem & { isSending?: boolean }

export type SendWay = 'now' | 'again'

export type Inside = { text: string; way?: SendWay; canEdit: boolean; canRemove: boolean }

export const takesNow = (chat: Chat | null | undefined, state: AppState): boolean => {
  const run = chat && latestRun(chat)
  return run?.state === 'running' && takesLine(chat, state) && state.agentRuns?.find(({ id }) => id === run.id)?.takesMessages === true
}

const WHY: Record<Exclude<NotNow, 'agent'>, string> = {
  file: 'This has a file, so it starts after this work.',
  quote: 'This has a quote, so it starts after this work.',
  document: 'This has a document, so it starts after this work.',
  other_ai: 'This is for another AI, so it starts after this work.',
  costs: 'The AI for this work costs money per use now. This starts after this work only if the AI costs nothing then.',
  stopping: 'This work is about to end. This starts after it.',
  full: 'Legan has many messages to read first. This starts after this work.',
}

const LOST = 'Not known yet if Legan read this, because its computer lost contact.'

const isLost = ({ run }: Item, runs: Chat['runs']): boolean => runs.find(({ id }) => id === run)?.state === 'lost'

export function insideTurn(item: Item, { runs }: Pick<Chat, 'runs'>, takes: boolean, stays = false): Inside | null {
  const { state, notNow, leaving, isSending } = item
  if (isSending) return null
  if (state === 'handed') {
    if (isLost(item, runs)) return { text: `${LOST}${leaving ? ' If not, it is taken back.' : ''}`, canEdit: false, canRemove: !leaving && !stays }
    if (leaving) return { text: 'Taking it back…', canEdit: false, canRemove: false }
    return { text: 'Waits for Legan’s next step.', canEdit: !stays, canRemove: !stays }
  }
  if (state === 'unclear' && leaving) return { text: 'You took this back, but Legan may have read it first.', canEdit: false, canRemove: true }
  if (state === 'unclear') return { text: 'Legan may have read this. ' + (item.says || 'It is sent again only if you choose to.'), way: 'again', canEdit: false, canRemove: true }
  if (state !== 'waiting' || !isLive(latestRun({ runs })) || notNow === 'agent') return null
  if (notNow) return { text: WHY[notNow], ...(notNow === 'full' && takes && { way: 'now' as const }), canEdit: true, canRemove: true }
  return takes ? { text: 'Waits until Legan is done.', way: 'now', canEdit: true, canRemove: true } : null
}

export function insideAloud({ runs, activities }: Pick<AgentSession, 'runs' | 'activities'>, line: readonly Item[]): Reason[] {
  return [
    ...line.flatMap(item => {
      const inside = insideTurn(item, { runs }, false)
      return inside && (item.state !== 'handed' || !item.leaving || isLost(item, runs)) ? [{ key: `${item.requestId}\n${inside.text}`, text: inside.text.replace(/^Waits/, 'Your message waits').replace(/^You took this/, 'You took your message') }] : []
    }),
    ...activities.flatMap(({ id, inside, by }) => (inside && !by ? [{ key: `${id}\nread`, text: 'Legan read your message.' }] : [])),
  ]
}

export type Piece<T> = { message: T | null; steps: T[]; seconds: number; isFirst?: boolean; isLast?: boolean }

export function piecesOf<T extends Pick<SessionActivity, 'at' | 'inside'>>(work: readonly T[], run: SessionRun): Piece<T>[] {
  const pieces: Piece<T>[] = [{ message: null, steps: [], seconds: runSeconds(run) ?? 0 }]
  let from = Date.parse(run.claimedAt ?? run.startedAt)
  for (const step of work) {
    const piece = pieces.at(-1)!
    if (!step.inside) {
      piece.steps.push(step)
      continue
    }
    const at = Date.parse(step.at)
    const all = piece.seconds
    piece.seconds = Math.min(all, Math.max(1, Math.round((at - from) / 1000)))
    from = at
    pieces.push({ message: step, steps: [], seconds: Math.max(1, all - piece.seconds) })
  }
  const worked = pieces.filter(({ steps }) => steps.length > 0)
  return pieces.map(piece => ({ ...piece, isFirst: piece === worked[0], isLast: piece === worked.at(-1) }))
}
