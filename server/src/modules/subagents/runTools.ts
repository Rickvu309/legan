import { createHash } from 'node:crypto'
import { z } from 'zod'
import { isAgent, nameOf } from '../../platform/agents/agentList.ts'
import { tool, ToolRefused, type Clock, type Db, type RunId, type Tool } from '../../platform/index.ts'
import type { RunFile, RunsHandle, RunView } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { asItWasText, checkedText, nowText, forThePerson, messagedAgainText, messagedText, saidBefore, sentText, startedText, stoppedText, waitsAgainText, waitsText, type Checked, type KnownPart, type RefusedPart, type StartedPart, type Who } from './answers.ts'
import { keepTold, messagePart, partOf, toldBefore } from './calls.ts'
import type { Access } from './choiceRules.ts'
import { whatItIs, type Choices } from './computersText.ts'
import type { Along, NamesFiles, OpenFiles } from './filesAlong.ts'
import { filesNamed } from './givenFiles.ts'
import type { ListedSubagent, SubagentsHandle } from './index.ts'
import type { InTurn } from './inTurn.ts'
import type { Holding } from './keys.ts'
import { ANSWER_WAIT_MS, AT_ONCE, FILE_CHARS, FILES_AT_ONCE, KEY_LIMIT, MESSAGES_AT_ONCE, MOST_ROUNDS, TITLE_LIMIT } from './limits.ts'
import { uniqueNames } from './names.ts'
import { givesText } from './rights.ts'
import { settingOf } from './setting.ts'
import { sendEach, type ToSend } from './several.ts'
import { shortName, subagentNamed } from './shortNames.ts'
import { FOR_THE_PERSON, type Call } from './start.ts'
import { startIds, type Store } from './store.ts'
import { closed } from './tools.ts'
import { findAi } from './wantedAi.ts'
import { isKnownEnd } from './whyEnded.ts'

export const START_RULES = `You can start sub-agents: other chats of this person that do a part of the work for you, also with another AI and on another computer. Use them when parts can be done side by side, when the person asks for another AI, or for a second look at your work. Do small things yourself.
After you start sub-agents, finish what you can do without them, say in one or two sentences what you started, and end your turn. Do not sleep or check again and again. Legan starts your next turn when they are done, or earlier when one fails or asks something, and gives you their answers. Only when nothing else is left to do and the answer should be there within seconds, such as a short check, set wait: true: you then go on in this turn when it comes in time.`

export type ToChat = { files: NamesFiles; open: OpenFiles; ask(holder: Holding, name: string, question: string, asksInCall: number, kind: 'ask' | 'review', along: Along, note: string | null): Promise<string>; work(holder: Holding, name: string, message: string): Promise<string>; takeBack(holder: Holding, name: string): Promise<string> }
export type QuestionFor = (holder: Holding, session: string) => Promise<'main' | 'person' | null>
type Deps = { records: Pick<WorkspaceHandle, 'get'>; work: Pick<RunsHandle, 'choices' | 'get' | 'events' | 'chats' | 'search'>; subagents: Pick<SubagentsHandle, 'start' | 'list' | 'stopFor'>; db: Db; clock: Clock; questionFor: QuestionFor; given: Store['given']; toChat: ToChat; readsNow: () => boolean; inTurn: InTurn; signal: AbortSignal }

type Begun = { session: string; isNew: boolean; note: string | null }

const SHOWN = 10
const WAIT = `True lets this call wait for up to ${ANSWER_WAIT_MS / 1000} seconds and gives you the result, so you go on in this turn.`
const STEPS_BACK = 50
const PLACED = { now: nowText, waits: waitsText, waits_already: waitsAgainText, has_it: messagedAgainText }

const partSchema = z.strictObject({
  key: z.string().trim().min(1).max(KEY_LIMIT).describe('A short name for this part, such as "compare-prices". The same key in this chat never starts a second sub-agent, so use it again when you repeat a call.'),
  title: z.string().trim().min(1).max(TITLE_LIMIT).describe('A few words that the person sees in their list of chats.'),
  task: z.string().trim().min(1).describe('All that the sub-agent has to know and do, and what its answer has to contain. It can ask you once when something is missing, so it doesn’t have to guess.'),
  agent: z.string().trim().min(1).max(200).optional().describe('The agent, if it matters, such as the one that the person named.'),
  model: z.string().trim().min(1).max(200).optional().describe('The model, by the name in list_computers.'),
  computer: z.string().trim().min(1).max(120).optional().describe('The computer, by its name, if it matters.'),
  documents: z.array(z.string().min(1).max(200)).max(50).optional().describe('Ids of documents of this chat that it needs.'),
  files: z.array(z.string().min(1).max(500)).max(50).optional().describe('Names of files of this chat that it needs, as they are in your folder.'),
})
type Part = z.output<typeof partSchema>

const chatField = z.string().trim().min(1).max(60)
const otherChat = (chat: string): string | null => (/^@?chat-/i.test(chat) ? chat.replace('@', '').toLowerCase() : null)
const messageSchema = z.strictObject({
  chat: chatField.describe('A1 for a sub-agent of this chat, or the short name from find_chats, such as chat-7f3k2a9b.'),
  message: z.string().trim().min(1).describe('For a sub-agent: its next task, or the answer to its question. For another chat: your question or the work, with all that it has to know.'),
  files: z.array(z.string().min(1).max(500)).max(FILES_AT_ONCE).optional().describe(`With “ask” or “review” only: names of files in your folder whose text that chat should read. It gets their text, up to ${FILE_CHARS.toLocaleString('en-US')} characters in all, not the files.`),
  kind: z.enum(['ask', 'review', 'work']).optional().describe('For a chat-… only, and needed there: “ask” for a question, “review” when that chat should check your text until it agrees, “work” when that chat should do something.'),
})

export function placeOf(run: RunView, choices: Choices): { ai: string; computer: string | null } {
  const source = run.choice?.source
  const choice = source ? choices.flatMap(({ agents }) => agents).find(one => one.source === source || one.own === source) : undefined
  const program = choice ? whatItIs(choice) : isAgent(run.agent) ? nameOf(run.agent) : 'An AI'
  return { ai: [program, run.model].filter(Boolean).join(', '), computer: uniqueNames(choices).get(run.machineId ?? run.requestedMachineId ?? '') ?? null }
}

export function waitsOf({ state, queuedCause }: RunView): string | null {
  if (state !== 'queued' || !queuedCause) return null
  return queuedCause === 'computer_full' ? 'It waits for a free place on a computer.' : 'It can’t start yet, because its computer or its AI isn’t ready. The person can see why in Router.'
}

const saidOf = ({ state, reason, error }: RunView): string | null => (state === 'failed' && !isKnownEnd({ reason }) ? error : null)
const notesOf = (...notes: (string | false | null | undefined)[]): string => notes.filter(Boolean).join(' ')
const NONE_ALONG: Along = { files: [], byName: [] }
const whoOf = (one: ListedSubagent) => ({ name: shortName(one), title: one.clean ? one.title : null })

export function runTools({ records, work, subagents, db, clock, questionFor, given: everGiven, toChat, readsNow, inTurn, signal }: Deps, holder: () => Holding): readonly Tool[] {
  async function working({ workspace, runId }: Holding) {
    const run = await work.get(workspace, runId)
    if (run?.state !== 'running') throw closed()
    return run
  }
  const listed = ({ workspace, runId }: Holding) => subagents.list(workspace, runId)

  async function named(held: Holding, asked: string) {
    const found = subagentNamed(await listed(held), asked, await everGiven(db, held.workspace, held.session))
    if ('refused' in found) throw new ToolRefused(found.refused)
    return found.found
  }

  async function newestStep({ workspace }: Holding, run: RunView): Promise<string | null> {
    if (run.state !== 'running') return null
    const page = await work.events(workspace, run.id, Math.max(0, run.lastSeq - STEPS_BACK))
    const label = page?.events.findLast(({ type }) => type === 'step')?.['label']
    return typeof label === 'string' && label ? label : null
  }

  const opened = ({ workspace, person, runId }: Holding, wanted: readonly { sessionId: string; runId: RunId }[]) => db.tx(async tx => {
    const found = wanted.length ? await work.search.glance(tx, { workspace, person }, wanted) : []
    const texts = found.flatMap(({ hit }) => hit?.runId ?? [])
    if (!(await work.search.saw(tx, workspace, runId, { shown: false, texts, chats: [] }))) throw closed()
    return new Set(texts)
  })

  async function startPart(held: Holding, part: Part, choices: Choices, access: Access | null, files: readonly RunFile[], isKnown: boolean, each: boolean, call: Call): Promise<RefusedPart | Begun> {
    const { key, title, task, documents } = part
    const refusal = (refused: string): RefusedPart => ({ title, refused })
    const ai = isKnown ? { pick: {}, note: null } : findAi(choices, part, access)
    if ('refused' in ai) return refusal(ai.refused)
    const given = isKnown ? { files: [], byName: [] } : await filesNamed(part.files ?? [], files, 'task', some => toChat.open(held, some))
    if ('refused' in given) return refusal(given.refused)
    const one = partOf(held, 'start', key)
    const own = notesOf(ai.note, !held.filesSent && given.byName.length > 0 && asItWasText(given.byName))
    const answer = await subagents.start(held.workspace, {
      run: held.runId, key, title, task, files: given.files.map(({ fileId }) => fileId), each,
      ...(Object.keys(ai.pick).length > 0 && { pick: ai.pick }),
      ...(documents && !isKnown && { documents }),
    }, { keep: (tx, note) => keepTold(tx, one, notesOf(own, note)) }, call)
    if (answer.ok) {
      const before = answer.isNew ? null : await toldBefore(db, one)
      return { session: answer.subagent.session, isNew: answer.isNew || before !== null, note: notesOf(answer.isNew ? own : before, answer.note) || null }
    }
    if (answer.reason === 'stopped') throw closed()
    const all = choices.flatMap(({ agents }) => agents)
    const others = (answer.choices ?? []).map(other => {
      const choice = all.find(({ source }) => source === other.source)
      return choice ? whatItIs(choice) : other.name
    })
    return { ...refusal(answer.text), choices: [...new Set(others)] }
  }

  async function sendOne(holding: Holding, one: ToSend, asksInCall: number, along: Along, sentTo: (session: string, who: Who) => void): Promise<string> {
    const { chat, message, kind } = one
    const held = messagePart(holding, one)
    const before = await toldBefore(db, held)
    const other = otherChat(chat)
    if (other && !kind) throw new ToolRefused(`Say what you want from ${other} with kind: “ask” for a question that a copy of the chat answers without doing any work, “review” to have it check a text in rounds, or “work” for a task that the chat itself does as its next turn. This message was not sent.`)
    if (other) return before ?? (kind === 'work' ? toChat.work(held, other, message) : toChat.ask(held, other, message, asksInCall, kind!, along, !held.filesSent && along.byName.length > 0 ? asItWasText(along.byName) : null))
    const found = await named(held, chat)
    const who = whoOf(found)
    if (before !== null) {
      sentTo(found.session, who)
      return saidBefore(who, before)
    }
    if (found.state === 'waiting_input' && await questionFor(held, found.session) !== 'main') throw new ToolRefused(forThePerson(who))
    const key = held.call ? `message:${held.call}` : `message:${found.run}:${createHash('sha256').update(message).digest('hex').slice(0, 24)}`
    const answer = await subagents.start(held.workspace, { run: held.runId, key, to: found.session, title: found.title ?? shortName(found), task: message }, {
      before: tx => toldBefore(tx, held),
      keep: (tx, note, place) => keepTold(tx, held, place ? PLACED[place](who) : messagedText(who, note ?? null)),
    })
    if (answer.ok) {
      sentTo(found.session, who)
      const kept = await toldBefore(db, held)
      return kept ? saidBefore(who, kept) : answer.place ? PLACED[answer.place](who) : messagedText(who, answer.note ?? null)
    }
    if (answer.reason === 'stopped') throw closed()
    throw new ToolRefused(answer.reason === FOR_THE_PERSON ? forThePerson(who) : answer.text)
  }

  return [
    tool('start_subagent', `Start one or more sub-agents, up to ${AT_ONCE} at once. Each is a new chat of this person that sees only its task, not this chat, so write down everything it needs. Name an agent, model or computer only if it matters; otherwise the person’s default and a free computer are used. You don’t have to call list_computers first. Without wait, this tool answers at once, before the work is done. Then end your turn: Legan starts your next turn with their answers.`, {
      reads: false,
      repeats: true,
      files: 'subagents',
      input: z.strictObject({
        subagents: z.array(partSchema).min(1).max(AT_ONCE, `A chat can have only ${AT_ONCE} sub-agents at work at once, so one call takes at most ${AT_ONCE}, and this call started nothing. Send the first ${AT_ONCE} now, and the rest when one has ended.`).describe(`1 to ${AT_ONCE} parts of the work.`),
        each: z.boolean().optional().describe('True gives you each result as soon as one of these is done: in this call while it waits, and otherwise with your next turn, which Legan starts each time. Use it only when each answer is of use before the others are there. Without it, you get all answers together.'),
        wait: z.boolean().optional().describe(`${WAIT} Use it only when nothing else is left to do and the work is short. If the work takes longer, end your turn and get the result with your next turn.`),
      }),
      async use({ subagents: parts, each = false, wait = false }) {
        const held = holder()
        const since = clock.now()
        const main = await working(held)
        const stays = wait && !!held.call
        const had = stays ? await inTurn.before(held) : null
        if (had !== null) return had
        const [choices, before, files, setting] = await Promise.all([
          work.choices(held.workspace, held.person, held.outside),
          listed(held),
          parts.some(part => part.files?.length) ? work.chats.files(db, held.workspace, held.runId) : [],
          settingOf(records, held.workspace),
        ])
        const access = setting && { ownSource: main.choice?.source ?? null, usual: setting.source ?? null, not: setting.not }
        const known = new Set(before.map(({ session }) => session))
        const keys = new Set<string>()
        const done: (RefusedPart | Begun)[] = []
        const call: Call = {}
        for (const part of parts) {
          if (keys.has(part.key)) done.push({ title: part.title, refused: 'Another part of this call has the same key. Give each part its own key.' })
          else done.push(await startPart(held, part, choices, access, files, known.has(startIds(held.session, part.key).session), each, call))
          keys.add(part.key)
        }
        const now = await listed(held)
        const lines = await Promise.all(done.map(async (one, i): Promise<StartedPart | KnownPart | RefusedPart> => {
          if ('refused' in one) return one
          const its = now.find(({ session }) => session === one.session)
          const run = its && await work.get(held.workspace, its.run)
          if (!its || !run) return { title: parts[i]!.title, refused: 'The person deleted the chat of this sub-agent. If this work is still needed, start a new one with a new key.' }
          return !one.isNew ? { ...whoOf(its), state: run.state } : { name: shortName(its), title: its.title, ...placeOf(run, choices), waits: waitsOf(run), note: one.note }
        }))
        const text = startedText(lines, each)
        if (lines.every(line => 'refused' in line)) throw new ToolRefused(text)
        if (!stays) return text
        const sessions = done.flatMap(one => ('refused' in one ? [] : [one.session]))
        return inTurn.stay(held, { sessions, each, since }, ({ text: told, after }) => {
          const shown = lines.map((line, i) => {
            const one = done[i]!
            const its = 'refused' in one ? undefined : after.get(one.session)
            if (!its || 'refused' in line) return line
            return 'state' in line ? { ...line, state: its.state } : { ...line, waits: its.state === 'queued' ? line.waits : null }
          })
          return [startedText(shown, each, after.size ? [...after.values()].filter(({ goes }) => goes).length : null), told].filter(Boolean).join('\n\n')
        }, signal)
      },
    }),
    tool('check_subagents', 'See the sub-agents of this chat: which still work, on which computer and model, and their newest step. Use it when the person asks how it goes. Don’t use it to wait: Legan starts your next turn when they are done.', {
      reads: true,
      input: z.strictObject({}),
      async use() {
        const held = holder()
        const all = await listed(held)
        const shown = all.filter((one, i) => one.goesOn || one.waiting > 0 || i >= all.length - SHOWN)
        const choices = shown.length ? await work.choices(held.workspace, held.person, held.outside) : []
        const read = await Promise.all(shown.map(async one => {
          const run = await work.get(held.workspace, one.run)
          if (!run) return []
          const [step, asks] = await Promise.all([newestStep(held, run), run.state === 'waiting_input' ? questionFor(held, one.session) : null])
          return [{ one, run, step, asks }]
        }))
        const seen = read.flat().map(({ one, run, ...text }) => {
          const its = { ...one, clean: one.clean && run.mode === 'work' && run.web }
          return { its, run, ...text, readable: givesText(held, { outside: !its.clean }) }
        })
        const open = await opened(held, seen.flatMap(({ its, run, step, asks, readable }) => (readable && (step || (asks === 'main' && run.question) || saidOf(run)) ? [{ sessionId: its.session, runId: run.id }] : [])))
        const checked = seen.map(({ its, run, step, asks, readable }): Checked => {
          const isOpen = readable && open.has(run.id)
          return {
            ...whoOf(its), titleOutside: !its.clean && readable ? its.title : null, state: run.state, isStopAsked: run.stopRequested, ...placeOf(run, choices), waits: waitsOf(run),
            minutes: Math.max(0, Math.floor((clock.now().getTime() - Date.parse(run.claimedAt ?? run.createdAt)) / 60_000)),
            step: isOpen ? step : null, asks, question: isOpen ? run.question : null, ended: its.isOfOther ? { reason: null, resetsAt: null } : { reason: run.reason, resetsAt: run.limit?.resetsAt ?? null }, said: isOpen ? saidOf(run) : null, isReadable: readable, waiting: its.waiting, inside: its.inside,
          }
        })
        return checkedText(checked, all.length - checked.length)
      },
    }),
    tool('stop_subagent', 'Stop one sub-agent of this chat, by its short name. What it has done so far stays in its chat. With the short name of another chat, such as chat-7f3k2a9b, take back the work that you gave it and that still waits there.', {
      reads: false,
      repeats: true,
      input: z.strictObject({ chat: chatField.describe('Its short name in this chat, such as A1, or chat-… to take back work that waits.') }),
      async use({ chat }) {
        const held = partOf(holder(), 'stop', chat)
        await working(held)
        const other = otherChat(chat)
        if (other) return await toldBefore(db, held) ?? toChat.takeBack(held, other)
        const found = await named(held, chat)
        return subagents.stopFor(held, found.session, ended => stoppedText(whoOf(found), ended))
      },
    }),
    tool('message_chat', `Send a message to another chat of this person. With the short name of one of your sub-agents, such as A1, you give it its next task or answer its question. ${readsNow() ? 'While it still works on what you gave it, it reads your message at its next step. If that isn’t possible, your message waits and starts by itself as its next turn.' : 'While it still works, your message waits and starts by itself as its next turn.'} When it asked you something, your message is the answer and goes before a message of the person that waits there. Then end your turn, or set wait for a short task: you get the result by itself, so don’t send the message again and don’t check. If that turn fails or is stopped, Legan tells you that the message wasn’t read. With the short name of any other chat, such as chat-7f3k2a9b, say what you want with kind. “ask” is a question: a copy of that chat answers from what it knows and may read its files, but it does no work and changes nothing; its answer mostly comes back from this call. “review” is a question in rounds: that copy reads your text and says that it agrees or lists what is open; you change the text and send it again with the same kind, up to ${MOST_ROUNDS} times. It sees only your message, the text of the files that you name with it, and its own folder. In a later round name only the files that changed; it keeps the others. “work” is a task: that chat itself does it as its next turn, in its own folder and with its own AI, and the person sees it there. If it is busy, the work waits until its turn is done. After a task, end your turn when you have nothing else to do: Legan starts your next turn when it is done. Ask only what you can’t find with read_chat.`, {
      reads: false,
      repeats: true,
      files: 'messages',
      input: z.strictObject({
        messages: z.array(messageSchema).min(1).max(MESSAGES_AT_ONCE, `One call takes at most ${MESSAGES_AT_ONCE} messages, and this call sent nothing. Send the first ${MESSAGES_AT_ONCE} now, and the rest with the next call.`).describe(`1 to ${MESSAGES_AT_ONCE} messages, each to another chat. A file that can’t go along stops the whole call. When a message is refused for another reason, the others are still sent.`),
        wait: z.boolean().optional().describe(`For your own sub-agents only. ${WAIT} Use it only when nothing else is left to do and the answer should come quickly. If it takes longer, end your turn and get the result with your next turn.`) }),
      async use({ messages, wait = false }) {
        const held = holder()
        const since = clock.now()
        await working(held)
        const stays = wait && !!held.call
        const had = stays ? await inTurn.before(held) : null
        if (had !== null) return had
        const along = await toChat.files(held, messages)
        const own = new Map<ToSend, { session: string; who: Who }>()
        const send = (one: ToSend, asksInCall: number) => sendOne(held, one, asksInCall, along.get(one) ?? NONE_ALONG, (session, who) => void own.set(one, { session, who }))
        return sendEach(messages, send, async shown => {
          const text = shown(words => words)
          if (!stays || !own.size) return text
          return inTurn.stay(held, { sessions: [...own.values()].map(({ session }) => session), each: false, since }, ({ text: told, after }) => [shown((words, one) => {
            const its = own.get(one)
            const now = its && after.get(its.session)
            return its && now ? sentText(its.who, words, now) : words
          }), told].filter(Boolean).join('\n\n'), signal)
        })
      },
    }),
  ]
}
