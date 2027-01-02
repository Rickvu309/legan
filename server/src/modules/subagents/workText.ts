import type { HeldBy, Progress } from './fromRuns.ts'
import { because, GO_ON } from './whyEnded.ts'
import type { What } from './decide.ts'

const day = (at: string): string => `${at.slice(0, 16).replace('T', ' ')} UTC`

const HELD: Record<HeldBy['state'], string> = {
  failed: 'its last turn failed',
  stopped: 'its last turn was stopped before it was done',
  waiting_input: 'it asks the person something, and that comes first',
  lost: 'the computer of that chat is gone',
}
const REFUSED = {
  subagents_off: 'sub-agents were turned off',
  only_named: 'the person lets you use only the chats that they name with @ in this chat',
  not_agreed: 'the person has to agree first now, and has not agreed to this',
  said_no: 'the person said no to your request about that chat',
  mark_unseen: 'a file of this message now holds text from someone else',
  chat_closed: 'this chat may no longer use that chat',
  chat_deleted: 'that chat was deleted',
  files_closed: 'one of the files that you sent was deleted or is private now',
  costs: 'its AI may cost money for each use, and the person didn’t name that chat with @ in this request',
  not_for_work: 'that chat takes no work from other chats',
}
export type Refusal = keyof typeof REFUSED

export const isRefused = (reason: string | null): reason is Refusal => reason !== null && Object.hasOwn(REFUSED, reason)
export const MARK_UNSEEN = 'mark_unseen' satisfies Refusal
export const notAgain = (reason: string | null): string => (reason === MARK_UNSEEN ? 'You can send the same message again, and then Legan asks the person again.' : 'Don’t send it again.')
export const refusedBecause = (reason: string | null): string => (isRefused(reason) ? REFUSED[reason] : because(reason) ?? 'Legan couldn’t start it there')

const back = (name: string): string => `take it back with stop_subagent and the name ${name}, and give the work to another chat`

export const whyHeld = ({ state, resetsAt }: Pick<HeldBy, 'state' | 'resetsAt'>): string =>
  `The work waits, because ${resetsAt ? `its AI reached its plan limit, which ends at ${day(resetsAt)}` : HELD[state]}.`
const waysOn = (name: string, state: string | null): string =>
  state === 'waiting_input' ? `It starts by itself after that. You can also ${back(name)}.` : `Send the same message again to start it now, or ${back(name)}.`

const LATER = 'What it did comes with a later turn of yours. Don’t wait and don’t check. Go on with what you can do without it, or end your turn: Legan starts your next turn when the work is done.'

export const sentText = (name: string, isBusy: boolean): string => `${name} has the work. ${isBusy ? 'It still does something else, so your work starts after that.' : 'It starts now.'} ${LATER}`
export const heldBackText = (name: string, held: HeldBy): string => `${name} has the work, but can’t start it yet. ${whyHeld(held)} ${waysOn(name, held.state)}`
export const WAITS_FOR_OWN = 'It waits for what it started itself.'
export const againText = (name: string, waits = false): string => `${name} has this work already, so nothing was sent twice. ${waits ? `${WAITS_FOR_OWN} ` : ''}${LATER}`
export const startsNowText = (name: string): string => `The work that waited for ${name} starts now. ${LATER}`
export const takenBackText = (name: string, count: number): string => `${count === 1 ? 'The work' : `The ${count} pieces of work`} that waited for ${name} ${count === 1 ? 'is' : 'are'} taken back.`
export const noneWaitsText = (name: string): string => `No work of this chat waits for ${name}. What a chat has already started, only the person can stop there.`

export function workSays(name: string, what: What, { state, reason, waits, stopAsked, runId }: Pick<Progress, 'state' | 'reason' | 'waits' | 'stopAsked' | 'runId'>, ended: string): string {
  const isInLine = runId.startsWith('wait_')
  switch (what) {
    case 'done': return 'has done the work that you gave it.'
    case 'failed': return isInLine && reason === ('chat_deleted' satisfies Refusal) ? 'did not finish the work that you gave it, because the person deleted that chat.' : isInLine ? `couldn’t start the work that you gave it, because ${waits ?? refusedBecause(reason)}.` : `did not finish the work that you gave it. It ${ended}`
    case 'stopped': return isInLine && reason === 'talk_stopped' ? 'didn’t start the work that you gave it, because the person stopped this talk. Don’t write to that chat again now. A new message of the person opens the way again.' : isInLine ? 'didn’t start the work that you gave it, because what it did before was stopped.' : stopAsked ? 'was stopped by the person before the work that you gave it was done.' : `was stopped by its computer before the work that you gave it was done. Nobody asked for that. ${GO_ON}`
    case 'lost': return stopAsked ? 'was stopped while it did the work that you gave it, and has lost contact with its computer. It doesn’t go on with that work when the computer is back.' : 'has lost contact with its computer while it did the work that you gave it. It may go on when the computer is back. You can wait, or give the work to another chat, but then it may be done twice.'
    case 'asks': return 'asks something about the work that you gave it. The person sees the question in that chat.'
    default: return isInLine ? `can’t start the work that you gave it yet. ${waits ?? ''} ${waysOn(name, reason)}` : `can’t start the work that you gave it yet. ${(state === 'queued' && waits) || 'Its computer or its AI isn’t ready.'} You can wait, or give the work to another chat.`
  }
}
