import { HttpError, whole, type AccountId, type Platform, type RunId, type Tx } from '../../platform/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import type { RunFile, RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { createAi, type AskedAi, type Known } from './ai.ts'
import { CANT_START_MS } from './decide.ts'
import type { WaitingMessage } from './fromRuns.ts'
import { openFiles } from './givenFiles.ts'
import { AT_ONCE, KEY_LIMIT, MESSAGES_PER_REQUEST, MOST_TRIES, PER_REQUEST, TITLE_LIMIT, WAITING_PER_SUBAGENT } from './limits.ts'
import { firstRequest } from './mayWrite.ts'
import { countBeforeSend } from './requestUsage.ts'
import type { Next, NextMessages, Over } from './next.ts'
import { requestAt } from './request.ts'
import { NotStarted, refused, type RefusedStart } from './refused.ts'
import { settingOf, type Setting } from './setting.ts'
import { nextId, startIds, type KeptStart, type LatestStart, type Store } from './store.ts'

export type StartAsk = { run: RunId; key: string; title: string; task: string; pick?: AskedAi; documents?: readonly string[]; files?: readonly string[]; to?: string; each?: boolean }
export type Subagent = { session: string; run: RunId; title: string; number: number }
export type Place = 'now' | 'waits' | 'waits_already' | 'has_it'
export type StartAnswer = { ok: true; subagent: Subagent; isNew: boolean; note?: string; place?: Place } | RefusedStart
export type Call = { seen?: Seen; started?: number }
type Main = NonNullable<Awaited<ReturnType<RunsHandle['chats']['asker']>>>
type Look = { main: Main; chat: Record<string, unknown>; requestRun: RunId; first: RunId; usual: Setting; going: number; sent: number; place: Place | null; over: readonly Over[]; latest: LatestStart | undefined }
type Seen = Look & { run: RunId; message: string; facts: Known }
type Deps = { platform: Platform; store: Store; records: Pick<WorkspaceHandle, 'get' | 'closedDocuments'>; machines: MachinesHandle; runs: RunsHandle; next: Next; questionFor: (tx: Tx, accountId: AccountId, main: string, session: string) => Promise<'main' | 'person' | null>; lookLater: (tx: Tx, accountId: AccountId, mainSession: string, at: Date) => Promise<void> }

type NewestRun = Awaited<ReturnType<RunsHandle['chats']['newest']>> extends ReadonlyMap<string, infer One> ? One : never
export type Done = { before?: (tx: Tx) => Promise<string | null>; keep: (tx: Tx, note: string | undefined, place?: Place) => Promise<void> }

type Kept = Subagent & Partial<Pick<KeptStart, 'asked'>>

class Before extends Error {
  readonly row: Kept
  constructor(row: Kept) {
    super('This request came before.')
    this.row = row
  }
}

class MustWait extends Error {}

const subagentOf = ({ session, run, title, number }: Subagent): Subagent => ({ session, run, title, number })

function checkAsk(ask: StartAsk, longest: number): void {
  const title = ask.title.trim()
  if (/\\u0000/.test(JSON.stringify(ask).replaceAll('\\\\', ''))) throw refused('not_text', 'The request holds a NUL character, which is no text. Take it out and send it again.')
  if (!ask.key.trim() || ask.key.length > KEY_LIMIT) throw refused('key', `Give each start a key of 1 to ${KEY_LIMIT} characters.`)
  if (!title || title.length > TITLE_LIMIT || /[\p{Cc}\u2028\u2029]/u.test(title)) throw refused('title', `Give the sub-agent a title of one line, 1 to ${TITLE_LIMIT} characters.`)
  if (ask.task.length > longest) throw refused('task_too_long', `The task is longer than ${longest.toLocaleString('en-US')} characters. Shorten it, or give the text to the sub-agent as a file.`)
}

function inputsOf(files: readonly RunFile[]): RunFile[] {
  const taken = new Set<string>()
  return files.map(({ fileId, path, document }) => {
    const name = path.split('/').at(-1) || 'file'
    const dot = name.lastIndexOf('.')
    const [stem, end] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
    let to = `inputs/${name}`
    for (let n = 2; taken.has(to); n++) to = `inputs/${stem} (${n})${end}`
    taken.add(to)
    return { fileId, path: to, ...(document && { document }) }
  })
}

export const FOR_THE_PERSON = 'for_the_person'

export function createStart({ platform, store, records, machines, runs, next, questionFor, lookLater }: Deps) {
  const ai = createAi({ platform, machines, runs })

  async function allowed(tx: Tx, accountId: AccountId, { run, key, to, task }: StartAsk, done: Done | undefined): Promise<Look> {
    const main = await runs.chats.asker(tx, accountId, run)
    if (!main || main.person !== accountId) throw refused('not_here', 'Only a chat of the person themselves can start a sub-agent.')
    await store.hold(tx, accountId, main.sessionId)
    const before = await store.byKey(tx, accountId, main.sessionId, key)
    if (before && (before.isNext !== (to !== undefined) || (to !== undefined && before.session !== to))) throw refused('key_used', 'This chat used that key before for something else. Give a new key for each new sub-agent and for each next message.')
    const session = to ?? startIds(main.sessionId, key).session
    const rows = await store.latest(tx, accountId, main.sessionId)
    const newest = await runs.chats.newest(tx, accountId, [...new Set([session, ...rows.map(row => row.session)])])
    const isKnown = to === undefined ? newest.has(session) : rows.some(row => row.session === to)
    if (isKnown && !(await records.get(accountId, 'agentSessions', session, { tx }))) throw refused('deleted', 'The person deleted the chat of this sub-agent. If this work is still needed, start a new sub-agent with a new key.')
    const sentTo = rows.find(row => row.session === to)
    const kept = before ?? (sentTo && typeof await done?.before?.(tx) === 'string' ? sentTo : null)
    if (kept) throw new Before(kept)
    if (to === undefined && isKnown) throw refused('deleted', 'The sub-agent with that key no longer belongs to this chat, because one of the two chats was deleted before. If this work is still needed, start a new sub-agent with a new key.')
    const now = await runs.chats.asker(tx, accountId, run)
    if (!now?.works) throw refused('stopped', 'This chat no longer works on this request, so it starts nothing more.')
    if (await store.isSubagent(tx, accountId, main.sessionId)) throw refused('is_subagent', 'A sub-agent can’t start another sub-agent. Do this part of the work yourself.')
    if (!now.byHand) throw refused('not_here', 'Only a chat that a person started in the app can start a sub-agent. Do this work yourself.')
    const setting = await settingOf(records, accountId, { tx })
    if (!store.on(accountId) || !setting) throw refused('off', 'Sub-agents are turned off. The person can turn them on in Settings. Do this work yourself.')
    const chat = await records.get(accountId, 'agentSessions', main.sessionId, { tx })
    if (!chat?.data) throw refused('not_here', 'This chat was deleted, so it starts nothing more.')
    if (to !== undefined) {
      if (!isKnown) throw refused('unknown', 'This chat has no sub-agent with that id. Look at the list of its sub-agents.')
      if (newest.get(to)?.state === 'lost' && newest.get(to)?.goesOn) throw refused('lost', 'That sub-agent has lost contact with its computer, so it can’t take a message now. It may go on when the computer is back. You can wait, or start the work again elsewhere.')
    }
    if (to !== undefined && newest.get(to)?.state === 'waiting_input' && await questionFor(tx, accountId, main.sessionId, to) !== 'main') throw refused(FOR_THE_PERSON, 'That sub-agent asks something that only the person can answer, and they see the question. Don’t answer for them.')
    const messages: Pick<NextMessages, 'inside' | 'goes' | 'over'> = rows.length ? await next.of(tx, { accountId, main: main.sessionId }) : { inside: new Map(), goes: new Map(), over: [] }
    const over = messages.over.filter(one => one.session === to)
    const waiting = to === undefined ? [] : [...over.flatMap(one => (one.isRestart ? one.messages : [])), ...messages.goes.get(to) ?? []]
    const place = to === undefined ? null : await placeOf(tx, accountId, { run, task, to }, newest.get(to), { waiting, inside: messages.inside.get(to) ?? [] })
    const going = rows.filter(row => row.session !== to && (newest.get(row.session)?.goesOn || messages.goes.has(row.session))).length
    if (going >= AT_ONCE) throw refused('too_many_now', `This chat already has ${AT_ONCE} sub-agents at work, and that is the most at once. Wait until one has ended, or stop one.`)
    const chats: Pick<RunsHandle['chats'], 'asker'> = { asker: async (q, owner, one) => (one === run ? now : runs.chats.asker(q, owner, one)) }
    const requestRun = await requestAt(tx, chats, accountId, run)
    const { run: first } = await firstRequest(tx, chats, accountId, run)
    const sent = await countBeforeSend(tx, runs.line, accountId, first, to === undefined ? 'start' : 'message')
    if (to !== undefined && place !== 'has_it' && place !== 'waits_already' && sent >= MESSAGES_PER_REQUEST) throw refused('too_many_messages', `This request of the person already sent ${MESSAGES_PER_REQUEST} next messages to its sub-agents, and that is the most for one request. Finish with what you have, or ask the person to go on with a new message.`)
    if (to === undefined && sent >= PER_REQUEST) throw refused('too_many_for_request', `This request of the person already started ${PER_REQUEST} sub-agents, and that is the most for one request. Do the rest yourself, or ask the person to go on with a new message.`)
    return { main: now, chat: chat.data as Record<string, unknown>, requestRun, first, usual: setting, going, sent, place, over, latest: sentTo }
  }

  async function placeOf(tx: Tx, accountId: AccountId, { run, task, to }: Pick<StartAsk, 'run' | 'task' | 'to'>, its: NewestRun | undefined, { waiting, inside }: Record<'waiting' | 'inside', readonly WaitingMessage[]>): Promise<Place | null> {
    if (its?.state === 'waiting_input') return null
    const own = to === undefined ? null : await runs.line.ownWaits(tx, accountId, to)
    if (!(its?.goesOn || waiting.length || own)) return null
    const turn = its?.goesOn ? await runs.chats.asker(tx, accountId, its.runId) : null
    if (turn?.writerRun === run && turn.message === task.trim()) return 'has_it'
    if (its?.goesOn && inside.some(one => one.run === its.runId && one.state !== 'unclear' && one.writtenBy?.by === 'agent' && one.writtenBy.run === run && one.message === task.trim())) return 'has_it'
    if (waiting.some(({ message }) => message === task.trim())) return 'waits_already'
    if (own === 'held') throw refused('person_first', 'A message of the person waits in that sub-agent’s chat, and only they can let it start. Tell them, or start a new sub-agent for this.')
    if (waiting.length + inside.filter(({ state }) => state === 'handed').length >= WAITING_PER_SUBAGENT) throw refused('too_many_waiting', `${WAITING_PER_SUBAGENT} messages wait for that sub-agent already, and that is the most. It reads them one after the other. End your turn now: Legan starts your next turn when it is done.`)
    return 'waits'
  }

  async function checked(accountId: AccountId, ask: StartAsk, done: Done | undefined): Promise<Look | StartAnswer> {
    return platform.db.tx(async tx => {
      const found = await allowed(tx, accountId, ask, done)
      const { main, first, place, over, latest } = found
      if (!place || !latest) {
        await next.end(tx, accountId, over)
        return found
      }
      const placed = place !== 'waits' ? place : await next.put(tx, { accountId, main: main.sessionId }, { session: latest.session, person: main.person, run: ask.run, key: nextId(main.sessionId, ask.key), request: first, message: ask.task })
      await done?.keep(tx, undefined, placed)
      return { ok: true, subagent: subagentOf(latest), isNew: place === 'waits', place: placed }
    })
  }

  async function look(accountId: AccountId, ask: StartAsk, done: Done | undefined): Promise<Seen | StartAnswer> {
    const seen = await checked(accountId, ask, done)
    if ('ok' in seen) return seen
    const { main, requestRun } = seen
    const asked = requestRun === ask.run ? main : await runs.chats.asker(platform.db, accountId, requestRun)
    const message = asked?.sessionId === main.sessionId ? (await runs.chats.ownWords(platform.db, accountId, main.person, { run: requestRun })).join('\n') : ''
    return { ...seen, run: ask.run, message, facts: await ai.known(platform.db, accountId) }
  }

  async function covers({ seen, started = 0 }: Call, accountId: AccountId, { run, key, to }: StartAsk): Promise<Seen | null> {
    if (!seen || seen.run !== run || to !== undefined || seen.going + started >= AT_ONCE || seen.sent + started >= PER_REQUEST) return null
    const { sessionId } = seen.main
    if (await store.byKey(platform.db, accountId, sessionId, key)) return null
    return (await runs.chats.newest(platform.db, accountId, [startIds(sessionId, key).session])).size ? null : seen
  }

  async function given(accountId: AccountId, { run, documents = [], files = [] }: StartAsk, chat: Record<string, unknown>) {
    const made = chat['documents']
    const has = new Set<unknown>([...(documents.length ? await runs.givenTo(accountId, run) : []), ...(Array.isArray(made) ? made : [])])
    if (documents.some(id => !has.has(id))) throw refused('not_given', 'This chat doesn’t have one of those documents, so it can’t give it to a sub-agent. Name only documents that this chat was given.')
    const own = new Map((files.length ? await runs.chats.files(platform.db, accountId, run) : []).map(file => [file.fileId as string, file]))
    const inputs = [...new Set(files)].map(id => own.get(id))
    if (!inputs.every(file => !!file)) throw refused('not_given', 'This chat doesn’t have one of those files, so it can’t give it to a sub-agent. Name only files that this chat was given or made.')
    return { sources: [...new Set(documents)], inputs: inputsOf(await openFiles(records, accountId, inputs)) }
  }

  async function answered(accountId: AccountId, asked: readonly string[], subagent: Subagent, isNew: boolean, note?: string): Promise<StartAnswer> {
    const got = new Set<string>(asked.length ? [
      ...await runs.givenTo(accountId, subagent.run, { currentOnly: true }),
      ...((await runs.get(accountId, subagent.run))?.inputs ?? []).map(file => file.fileId),
    ] : [])
    const left = asked.filter(id => !got.has(id))
    const said = [note, left.length > 0 && `Not given to the sub-agent, because it was deleted or is private now: ${left.join(', ')}.`].filter(Boolean).join(' ')
    return { ok: true, subagent: subagentOf(subagent), isNew, ...(said && { note: said }) }
  }

  return async function start(accountId: AccountId, sent: StartAsk, done?: Done, call: Call = {}, tries = 1): Promise<StartAnswer> {
    try {
      checkAsk(sent, runs.chats.messageLimit)
      const ask = whole(sent)
      const seen = await covers(call, accountId, ask) ?? await look(accountId, ask, done)
      if ('ok' in seen) return seen
      if (seen !== call.seen) Object.assign(call, { seen, started: 0 })
      const { main, chat, first, usual, message, facts } = seen
      const { sources, inputs } = await given(accountId, ask, chat)
      const about = { carries: [ask.run], main, session: ask.to ?? null, message, person: main.person }
      const chosen = await ai.choose(accountId, ask.pick ?? null, { ...about, usual }, facts)
      const ids = startIds(main.sessionId, ask.key)
      const session = ask.to ?? ids.session
      const title = ask.title.trim()
      const named = [...new Set([...ask.documents ?? [], ...ask.files ?? []])]
      let number = 0
      const view = await runs.start(accountId, {
        sessionId: session, requestId: ids.request, parent: main.sessionId, writtenBy: { by: 'agent', run: ask.run }, kind: 'chat',
        title, message: ask.task, projectId: main.projectId, startedBy: main.person,
        sources, inputs, chosen: main.chosen,
        pick: { source: chosen.source, model: chosen.model, ...(!chosen.modelChosen && { usualModel: true }), ...(chosen.account && { account: chosen.account }), ...(chosen.machine && { machine: chosen.machine }) },
        mark: chosen.mark,
        spread: true,
      }, {
        hasChecked: true,
        still: async tx => {
          const now = await allowed(tx, accountId, ask, done)
          if (now.place) throw new MustWait()
          if (main.chosen.some(id => !now.main.chosen.includes(id))) throw refused('changed', 'What the person allowed this chat to change became less just now. Send the same start again.')
          if ((await openFiles(records, accountId, inputs, { tx })).length < inputs.length) throw refused('not_given', 'One of those files comes from a document that was deleted or became private just now. Send it again without that file.')
          await ai.check(tx, accountId, chosen, { session: ask.to ?? null, main: now.main, usual: now.usual, message })
        },
        also: async (tx, run) => {
          number = await store.add(tx, accountId, { session, run: run.id, title, mainRun: ask.run, startedBy: main.person, mainSession: main.sessionId, key: ask.key, requestRun: first, isNext: ask.to !== undefined, asked: named, each: !!ask.each, at: platform.clock.now() })
          await lookLater(tx, accountId, main.sessionId, new Date(platform.clock.now().getTime() + CANT_START_MS))
          await done?.keep(tx, chosen.note)
        },
      })
      call.started = (call.started ?? 0) + 1
      return await answered(accountId, named, { session, run: view.id, title, number }, true, chosen.note)
    } catch (error) {
      if (error instanceof MustWait || (sent.to !== undefined && error instanceof HttpError && error.code === 'session_busy')) {
        if (tries < MOST_TRIES) return start(accountId, sent, done, {}, tries + 1)
        return { ok: false, reason: 'busy', text: 'That sub-agent still works. Send the message again.' }
      }
      if (error instanceof Before) return answered(accountId, error.row.asked ?? [], error.row, false)
      delete call.seen
      if (error instanceof NotStarted) return error.answer
      if (error instanceof HttpError && error.status < 500) return { ok: false, reason: error.code, text: error.message }
      throw error
    }
  }
}
