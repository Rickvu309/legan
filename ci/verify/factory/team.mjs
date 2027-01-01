import { runTools } from './chat.mjs'

const TEAM = /\[stand-in:team:([a-z]+)\\?\]/
export const PART = /\[stand-in:part:([a-z]+)(,stays)?\\?\]/
export const WOKEN = 'About your sub-agents. Legan wrote these lines'
const LINE = /^(A\d+) [^\n]+$(?:\n<<<TEXT_FROM_OUTSIDE id="([^"]+)">>>\n([\s\S]*?)\n<<<END_TEXT_FROM_OUTSIDE id="\2">>>)?/gm

export const COMPUTERS = ['Verify computer', 'Second computer']
const [HERE, THERE] = COMPUTERS
const PARTS = [
  { key: 'milk', title: 'Count the milk', agent: 'Claude Code', computer: HERE },
  { key: 'beans', title: 'Count the beans', agent: 'Codex', computer: THERE },
  { key: 'cups', title: 'Count the cups', agent: 'Grok Build', computer: THERE },
]

const MEANWHILE = [
  { key: 'milk', title: 'Count the milk', agent: 'Claude Code', computer: HERE, does: 'asks' },
  { key: 'beans', title: 'Count the beans', agent: 'Codex', computer: THERE, does: 'hears' },
  { key: 'lids', title: 'Count the lids', agent: 'Claude Code', computer: THERE, does: 'limited' },
]
const ONE_MORE = { key: 'cups', title: 'Count the cups', agent: 'Claude Code', computer: HERE, does: 'cups,stays' }

export const STEP_MS = 250
export const LIMITED = 'limited'

export const TEAMS = { all: [], open: [], lost: ['beans'], held: PARTS.map(({ key }) => key) }

const agentIn = (step, { agent }) => step === 'open' && agent === 'Grok Build' ? 'Claude Code' : agent

export const FOUND = {
  milk: 'The last carton is empty on Tuesday.',
  beans: 'Nine sacks stand behind the door.',
  cups: 'Forty are chipped and must go.',
  back: 'Two cartons are in the fridge at the back.',
}

export const teamStep = prompt => TEAM.exec(prompt.trimEnd().split('\n').at(-1))?.[1] ?? (prompt.includes(WOKEN) ? 'woken' : TEAM.exec(prompt)?.[1] ?? null)

export function partStep(prompt) {
  const [, name, stays] = PART.exec(prompt) ?? []
  return name ? { name, stays: !!stays } : null
}

export const heard = prompt => [...prompt.slice(prompt.indexOf(WOKEN)).matchAll(LINE)].map(([all, , , words]) => [all.split('\n', 1)[0], words].filter(Boolean).join(' '))

const taskOf = (key, does) => ({ key, task: `Count what is left and say it in one sentence. [stand-in:part:${does}]` })

const asPart = ({ key, does, ...part }) => ({ ...part, ...taskOf(key, does) })

function partsOf(step) {
  if (step === 'meanwhile') return MEANWHILE.map(asPart)
  return PARTS.map(part => ({ title: part.title, agent: agentIn(step, part), computer: part.computer, ...taskOf(part.key, `${part.key}${TEAMS[step].includes(part.key) ? ',stays' : ''}`) }))
}

const forever = () => new Promise(() => setInterval(() => {}, 1000))

async function lead(step, use, prompt, log) {
  if (step === 'woken') {
    const news = heard(prompt)
    for (const chat of news.flatMap(line => /^(A\d+) .* asks something\. /.exec(line)?.[1] ?? [])) await use('message_chat', { messages: [{ chat, message: 'The one at the back. [stand-in:part:back]' }] })
    return `Together: ${news.join(' ')}`
  }
  if (step === 'tells') {
    const said = await use('message_chat', { messages: [{ chat: 'A2', message: 'Count only the red sacks.' }] })
    if (!said.includes('reads it at its next step')) throw new Error(said)
    const more = await use('start_subagent', { subagents: [asPart(ONE_MORE)] })
    if (!more.startsWith('Started 1 of 1.')) throw new Error(more)
    return [prompt.includes(WOKEN) && `Together: ${heard(prompt).join(' ')}`, 'I told it, and I asked one more.'].filter(Boolean).join('\n\n')
  }
  if (step !== 'meanwhile' && !Object.hasOwn(TEAMS, step)) throw new Error(`it has no team "${step}", only ${[...Object.keys(TEAMS), 'meanwhile', 'tells'].join(', ')}`)
  const subagents = partsOf(step)
  log({ team: 'calls' })
  const answer = await use('start_subagent', { subagents })
  if (!answer.startsWith(`Started ${subagents.length} of ${subagents.length}.`)) throw new Error(answer)
  return step === 'held' ? forever() : 'I asked three sub-agents to count, and I go on when they are done.'
}

export const doTeam = (step, prompt, args, report) => runTools(args, report, use => lead(step, use, prompt, report.log))

export async function doPart({ name, stays }, countOnce) {
  if (name === 'asks') return 'I need one thing first.\nLEGAN_QUESTION: Which fridge holds the milk that counts?'
  if (name === 'hears') {
    for (let n = 1; ; n++) {
      const texts = await countOnce(n)
      if (texts.length) return `I read while I counted: ${texts.join(' and ')}`
    }
  }
  if (!Object.hasOwn(FOUND, name)) throw new Error(`there is no part "${name}", only ${Object.keys(FOUND).join(', ')}`)
  return stays ? forever() : FOUND[name]
}

export function teamTimes(calls) {
  const called = calls.findLast(({ team }) => team === 'calls')
  if (!called) return null
  const since = calls.filter(({ at }) => at >= called.at)
  const ended = ({ pid }) => since.find(call => call.ended && call.pid === pid)?.at ?? null
  const parts = since.filter(({ part, ended: isEnd }) => part && !isEnd)
  const woken = since.find(({ chat }) => chat === 'woken')
  const ends = parts.flatMap(part => ended(part) ?? []).toSorted()
  const between = (from, to) => Date.parse(to) - Date.parse(from)
  return {
    starts: parts.map(({ at }) => between(called.at, at)),
    isDone: !!woken && !!ended(woken),
    wakes: woken && ends.length ? between(ends.at(-1), woken.at) : null,
  }
}
