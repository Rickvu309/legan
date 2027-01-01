import type { AgentSession, SubagentsChat, SubagentsEarlierTalks, SubagentsTalk, SubagentsTalkMessage, SubagentsTalkText } from '../../../../shared/index.ts'
import { isLive, latestRun } from '../../lib/agent/agentSession.ts'
import { visibleText } from '../../lib/hiddenCharacters/hiddenCharacters.ts'
import { seesSubagents } from './seesSubagents.ts'
import type { Reason } from './threadVoice.ts'

type Chat = Pick<AgentSession, 'id' | 'runs' | 'activities' | 'talks'> & { mine?: unknown }
type TalkMark = { status: 'running' | 'waiting' | 'needs-review' | 'failed' | 'stopped' | 'idle'; done: boolean }

const NONE: readonly SubagentsTalk[] = []
const RUNNING = new Set<SubagentsTalk['state']>(['waits', 'open', 'works'])
const DONE = new Set<SubagentsTalk['state']>(['answered', 'done', 'agreed'])

export const talkSigns = (chat: Chat): string => (chat.talks && seesSubagents(chat) ? chat.talks.map(({ id, rev }) => `${id}:${rev}`).join(' ') || 'none' : '')

export const talkNeedsYou = (chat: Chat): boolean => !!chat.talks?.some(talk => talk.needsYou) && !isLive(latestRun(chat)) && seesSubagents(chat)

export const talksOf = (read: SubagentsChat | null): readonly SubagentsTalk[] => (read && 'talks' in read && read.talks) || NONE

const counted = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

export const earlierIn = (read: SubagentsChat | null): number => (read && 'earlierTalks' in read && read.earlierTalks) || 0

const asEarlier = (talk: SubagentsTalk): SubagentsTalk => ({ ...talk, needsYou: false, mayStop: false, openPoints: 0, why: null })

export function inView(talks: readonly SubagentsTalk[], seen: Map<string, SubagentsTalk>): SubagentsTalk[] {
  const now = new Set(talks.map(({ id }) => id))
  const stay = [...seen.values()].filter(({ id, state }) => !now.has(id) && !RUNNING.has(state) && state !== 'waits_for_chat').map(asEarlier)
  for (const talk of [...talks, ...stay]) seen.set(talk.id, talk)
  return [...talks, ...stay]
}

type Dated = SubagentsTalk & { signs: string }
export type EarlierLoaded = { talks: Dated[]; before: string | null }

export const datedBy = ({ talks, before }: SubagentsEarlierTalks, signs: string): EarlierLoaded => ({ talks: talks.map(talk => ({ ...talk, signs })), before })

export const stillTrue = (talk: Dated, signs: string): SubagentsTalk => (talk.signs === signs ? talk : asEarlier(talk))

export function withNext(loaded: EarlierLoaded | null, { talks, before }: EarlierLoaded): EarlierLoaded {
  const known = new Set(loaded?.talks.map(({ id }) => id))
  return { talks: [...loaded?.talks ?? [], ...talks.filter(({ id }) => !known.has(id))], before }
}

export const earlierLine = (count: number): string => `Show ${counted(count, 'earlier talk')}`

function whatFor({ asks, kind, state, round, mostRounds, messages }: SubagentsTalk): string {
  const isHere = asks === 'other'
  if (kind === 'work') return isHere ? 'Gave this chat work' : 'Work'
  if (kind === 'question') {
    const count = messages > 1 ? counted(messages, 'message') : '1 question'
    return isHere ? `${messages > 1 ? 'Sent' : 'Asked'} this chat ${count}` : count
  }
  const review = isHere ? 'Asked this chat for a review' : 'Review'
  if (RUNNING.has(state)) return `${review}, round ${round} of ${mostRounds}`
  return state === 'agreed' ? review : `${review}, ${counted(round, 'round')}`
}

export function talkState({ asks, kind, state, round, openPoints, why }: SubagentsTalk, needsYou: boolean): string {
  const isHere = asks === 'other'
  switch (state) {
    case 'waits': return kind === 'work' ? 'Waits for your answer' : isHere ? 'Waiting for the answer of this chat' : 'Waiting for its answer'
    case 'answered': return 'Answered'
    case 'waits_for_chat': return isHere ? 'Waits until this chat is free' : 'Waits until that chat is free'
    case 'works': return isHere ? 'This chat works on it' : 'Works on it'
    case 'done': return 'Done'
    case 'open': return openPoints ? `${counted(openPoints, 'point')} open` : 'Not agreed yet'
    case 'agreed': return `Agreed after ${counted(round, 'round')}`
    case 'undecided': return needsYou ? 'Not agreed: you decide' : 'Not agreed'
    case 'left': return openPoints ? `Ended with ${counted(openPoints, 'point')} open` : 'Ended before they agreed'
    case 'stopped': {
      const reason = why && visibleText(why)
      if (kind === 'review') return reason ?? 'You stopped the talk'
      return kind === 'work' && reason ? `Stopped. ${reason}` : 'Stopped'
    }
    case 'failed': return [kind === 'work' ? 'Failed.' : 'Couldn’t answer.', why && visibleText(why)].filter(Boolean).join(' ')
  }
}

export const talkFacts = (talk: SubagentsTalk, agent: string, needsYou: boolean): string[] => [...talk.asks === 'this' ? [agent] : [], whatFor(talk), talkState(talk, needsYou)]

export function talkMark({ state, kind }: SubagentsTalk, needsYou: boolean): TalkMark {
  if (state === 'waits' && kind === 'work') return { status: 'waiting', done: false }
  const status = RUNNING.has(state) ? 'running' : state === 'waits_for_chat' ? 'waiting' : needsYou ? 'needs-review' : state === 'failed' || state === 'stopped' ? state : 'idle'
  return { status, done: DONE.has(state) }
}

export function talksAloud(chat: Chat, read: SubagentsChat | null): Reason[] {
  const run = latestRun(chat)
  if (!run || !read || !seesSubagents(chat)) return []
  return talksOf(read).flatMap(talk => {
    const isSaid = talk.asks === 'this' && talk.at >= run.startedAt && (talk.state === 'agreed' || talk.state === 'failed' || (talk.state === 'undecided' && talk.needsYou && !isLive(run)))
    return isSaid ? [{ key: `${talk.id}\n${talk.at}\n${talk.state}`, text: `The talk with another chat: ${talkState({ ...talk, why: null }, true)}${talk.state === 'failed' ? '' : '.'}` }] : []
  })
}

export const isThisChat = (talk: Pick<SubagentsTalk, 'asks'>, message: Pick<SubagentsTalkMessage, 'side'>): boolean => (talk.asks === 'this') === (message.side === 'asks')

type Loaded = Pick<SubagentsTalkText, 'messages' | 'before' | 'open'>

export function withEarlier(loaded: Loaded, earlier: Loaded): Loaded {
  const known = new Set(loaded.messages.map(({ id }) => id))
  return { ...loaded, messages: [...earlier.messages.filter(({ id }) => !known.has(id)), ...loaded.messages], before: earlier.before }
}

export async function readAsFar(read: (before: string | null) => Promise<Loaded>, oldest: string | null): Promise<Loaded> {
  let loaded = await read(null)
  while (oldest && loaded.before !== null && !loaded.messages.some(({ id }) => id === oldest)) loaded = withEarlier(loaded, await read(loaded.before))
  return loaded
}

export const GONE: Record<NonNullable<SubagentsTalkMessage['missing']>, string> = { deleted: 'This text was deleted.', closed: 'You can no longer read this text.' }
