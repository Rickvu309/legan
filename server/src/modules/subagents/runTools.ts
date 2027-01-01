import { createHash } from 'node:crypto'
import { z } from 'zod'
import { isAgent, nameOf } from '../../platform/agents/agentList.ts'
import { tool, ToolRefused, type Clock, type Db, type RunId, type Tool } from '../../platform/index.ts'
import type { RunFile, RunsHandle, RunView } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { asItWasText, checkedText, forThePerson, messagedAgainText, messagedText, startedText, stillWorks, stoppedText, type Checked, type KnownPart, type RefusedPart, type StartedPart } from './answers.ts'
import { keepTold, partOf, toldBefore } from './calls.ts'
import type { Access } from './choiceRules.ts'
import { whatItIs, type Choices } from './computersText.ts'
import type { ListedSubagent, SubagentsHandle } from './index.ts'
import type { Holding } from './keys.ts'
import { AT_ONCE, KEY_LIMIT, MESSAGES_AT_ONCE, MOST_ROUNDS, TITLE_LIMIT } from './limits.ts'
import { uniqueNames } from './names.ts'
import { givesText } from './rights.ts'
import { settingOf } from './setting.ts'
import { sendEach, type ToSend } from './several.ts'
import { shortName, subagentNamed } from './shortNames.ts'
import type { Call } from './start.ts'
import { startIds, type Store } from './store.ts'
import { closed } from './tools.ts'
import { findAi } from './wantedAi.ts'
import { isKnownEnd } from './whyEnded.ts'

export const START_RULES = `You can start sub-agents: other chats of this person that do a part of the work for you, also with another AI and on another computer. Use them when parts can be done side by side, when the person asks for another AI, or for a second look at your work. Do small things yourself.
After you start sub-agents, finish what you can do without them, say in one or two sentences what you started, and end your turn. Do not wait, sleep or check again and again. Legan starts your next turn when they are done, or earlier when one fails or asks something, and gives you their answers.`

export type ToChat = { ask(holder: Holding, name: string, question: string, asksInCall: number, kind: 'ask' | 'review'): Promise<string>; work(holder: Holding, name: string, message: string): Promise<string>; takeBack(holder: Holding, name: string): Promise<string> }
export type QuestionFor = (holder: Holding, session: string) => Promise<'main' | 'person' | null>
type Deps = { records: Pick<WorkspaceHandle, 'get'>; work: Pick<RunsHandle, 'choices' | 'get' | 'events' | 'chats' | 'search'>; subagents: Pick<SubagentsHandle, 'start' | 'list' | 'stop'>; db: Db; clock: Clock; questionFor: QuestionFor; given: Store['given']; toChat: ToChat }

type Begun = { session: string; isNew: boolean; note: string | null }

const SHOWN = 10
const STEPS_BACK = 50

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
  kind: z.enum(['ask', 'review', 'work']).optional().describe('For a chat-… only, and needed there: “ask” for a question, “review” when that chat should check your text until it agrees, “work” when that chat should do something.'),
})

function filesNamed(names: readonly string[], all: readonly RunFile[]): { files: string[]; byName: string[] } | { refused: string } {
  const files: string[] = []
  const byName: string[] = []
  for (const name of names) {
    const wanted = name.replace(/^\.\//, '')
    const exact = all.filter(file => file.path === wanted || file.fileId === wanted)
    const found = exact.length ? exact.slice(-1) : all.filter(({ path }) => path.split('/').at(-1) === wanted)
    if (found.length > 1) return { refused: `${JSON.stringify(name)} fits ${found.length} files. Name one of them: ${found.slice(0, SHOWN).map(({ path }) => JSON.stringify(path)).join(', ')}.` }
    if (!found[0]) return { refused: `This chat has no file named ${JSON.stringify(name)} that Legan can give away. ${all.length ? `It has ${all.slice(-SHOWN).map(({ path }) => JSON.stringify(path)).join(', ')}.` : 'It has none.'} You can also write what matters into the task.` }
    files.push(found[0].fileId)
    if (found[0].fileId !== wanted) byName.push(found[0].path)
  }
  return { files, byName }
}

function placeOf(run: RunView, choices: Choices): { ai: string; computer: string | null } {
  const source = run.choice?.source
  const choice = source ? choices.flatMap(({ agents }) => agents).find(one => one.source === source || one.own === source) : undefined
  const program = choice ? whatItIs(choice) : isAgent(run.agent) ? nameOf(run.agent) : 'An AI'
  return { ai: [program, run.model].filter(Boolean).join(', '), computer: uniqueNames(choices).get(run.machineId ?? run.requestedMachineId ?? '') ?? null }
}

function waitsOf({ state, queuedCause }: RunView): string | null {
  if (state !== 'queued' || !queuedCause) return null
  return queuedCause === 'computer_full' ? 'It waits for a free place on a computer.' : 'It can’t start yet, because its computer or its AI isn’t ready. The person can see why in Router.'
}

const saidOf = ({ state, reason, error }: RunView): string | null => (state === 'failed' && !isKnownEnd({ reason }) ? error : null)
const notesOf = (...notes: (string | false | null | undefined)[]): string => notes.filter(Boolean).join(' ')
const whoOf = (one: ListedSubagent) => ({ name: shortName(one), title: one.clean ? one.title : null })

export function runTools({ records, work, subagents, db, clock, questionFor, given: everGiven, toChat }: Deps, holder: () => Holding): readonly Tool[] {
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
    const given = isKnown ? { files: [], byName: [] } : filesNamed(part.files ?? [], files)
    if ('refused' in given) return refusal(given.refused)
    const one = partOf(held, 'start', key)
    const own = notesOf(ai.note, !held.filesSent && given.byName.length > 0 && asItWasText(given.byName))
    const answer = await subagents.start(held.workspace, {
      run: held.runId, key, title, task, files: given.files, each,
      ...(Object.keys(ai.pick).length > 0 && { pick: ai.pick }),
      ...(documents && !isKnown && { documents }),
    }, (tx, note) => keepTold(tx, one, notesOf(own, note)), call)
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

  async function hasIt(held: Holding, session: string, message: string): Promise<boolean> {
    const its = (await listed(held)).find(one => one.session === session)
    const turn = its?.goesOn ? await work.chats.asker(db, held.workspace, its.run) : null
    return turn?.writerRun === held.runId && turn.message === message
  }

  async function sendOne(holding: Holding, { chat, message, kind }: ToSend, asksInCall: number): Promise<string> {
    const held = partOf(holding, 'message', chat, message, kind ?? '')
    const before = await toldBefore(db, held)
    const other = otherChat(chat)
    if (other && !kind) throw new ToolRefused(`Say what you want from ${other} with kind: “ask” for a question that a copy of the chat answers without doing any work, “review” to have it check a text in rounds, or “work” for a task that the chat itself does as its next turn. This message was not sent.`)
    if (other) return before ?? (kind === 'work' ? toChat.work(held, other, message) : toChat.ask(held, other, message, asksInCall, kind!))
    const found = await named(held, chat)
    const who = whoOf(found)
    if (before !== null) return messagedText(who, before || null)
    if (found.state === 'waiting_input' && await questionFor(held, found.session) !== 'main') throw new ToolRefused(forThePerson(who))
    const key = held.call ? `message:${held.call}` : `message:${found.run}:${createHash('sha256').update(message).digest('hex').slice(0, 24)}`
    const answer = await subagents.start(held.workspace, { run: held.runId, key, to: found.session, title: found.title ?? shortName(found), task: message }, (tx, note) => keepTold(tx, held, note ?? ''))
    if (answer.ok) return messagedText(who, (answer.isNew ? answer.note : await toldBefore(db, held) || answer.note) ?? null)
    if (answer.reason === 'stopped') throw closed()
    if (answer.reason === 'busy' && await hasIt(held, found.session, message)) return messagedAgainText(who)
    throw new ToolRefused(answer.reason === 'busy' ? stillWorks(who) : answer.text)
  }

  return [
    tool('start_subagent', `Start one or more sub-agents, up to ${AT_ONCE} at once. Each is a new chat of this person that sees only its task, not this chat, so write down everything it needs. Name an agent, model or computer only if it matters; otherwise the person’s default and a free computer are used. You don’t have to call list_computers first. This tool answers at once, before the work is done. Then end your turn: Legan starts your next turn with their answers.`, {
      reads: false,
      repeats: true,
      files: 'subagents',
      input: z.strictObject({
        subagents: z.array(partSchema).min(1).max(AT_ONCE, `A chat can have only ${AT_ONCE} sub-agents at work at once, so one call takes at most ${AT_ONCE}, and this call started nothing. Send the first ${AT_ONCE} now, and the rest when one has ended.`).describe(`1 to ${AT_ONCE} parts of the work.`),
        each: z.boolean().optional().describe('True starts your next turn each time one of these is done. Use it only when each answer is of use before the others are there. Without it, you get all answers together.'),
      }),
      async use({ subagents: parts, each = false }) {
        const held = holder()
        const main = await working(held)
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
        return text
      },
    }),
    tool('check_subagents', 'See the sub-agents of this chat: which still work, on which computer and model, and their newest step. Use it when the person asks how it goes. Don’t use it to wait: Legan starts your next turn when they are done.', {
      reads: true,
      input: z.strictObject({}),
      async use() {
        const held = holder()
        const all = await listed(held)
        const shown = all.filter((one, i) => one.goesOn || i >= all.length - SHOWN)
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
            ...whoOf(its), titleOutside: !its.clean && readable ? its.title : null, state: run.state, ...placeOf(run, choices), waits: waitsOf(run),
            minutes: Math.max(0, Math.floor((clock.now().getTime() - Date.parse(run.claimedAt ?? run.createdAt)) / 60_000)),
            step: isOpen ? step : null, asks, question: isOpen ? run.question : null, ended: its.isOfOther ? { reason: null, resetsAt: null } : { reason: run.reason, resetsAt: run.limit?.resetsAt ?? null }, said: isOpen ? saidOf(run) : null, isReadable: readable,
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
        return stoppedText(whoOf(found), await subagents.stop(held.workspace, held.person, held.session, found.session, 'main_agent', held))
      },
    }),
    tool('message_chat', `Send a message to another chat of this person. With the short name of one of your sub-agents, such as A1, you give it its next task or answer its question, when it has ended or asks something. With the short name of any other chat, such as chat-7f3k2a9b, say what you want with kind. “ask” is a question: a copy of that chat answers from what it knows and may read its files, but it does no work and changes nothing; its answer mostly comes back from this call. “review” is a question in rounds: that copy reads your text and says that it agrees or lists what is open; you change the text and send it again with the same kind, up to ${MOST_ROUNDS} times. It sees only the text in your message and its own folder, not your files, so put in all that it should check. “work” is a task: that chat itself does it as its next turn, in its own folder and with its own AI, and the person sees it there. If it is busy, the work waits until its turn is done. After a task, end your turn when you have nothing else to do: Legan starts your next turn when it is done. Ask only what you can’t find with read_chat.`, {
      reads: false,
      repeats: true,
      input: z.strictObject({ messages: z.array(messageSchema).min(1).max(MESSAGES_AT_ONCE, `One call takes at most ${MESSAGES_AT_ONCE} messages, and this call sent nothing. Send the first ${MESSAGES_AT_ONCE} now, and the rest with the next call.`).describe(`1 to ${MESSAGES_AT_ONCE} messages, each to another chat. When one is refused, the others are still sent.`) }),
      async use({ messages }) {
        const held = holder()
        await working(held)
        return sendEach(messages, (one, asksInCall) => sendOne(held, one, asksInCall))
      },
    }),
  ]
}
