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

export const TEAMS = { all: [], open: [], lost: ['beans'], held: PARTS.map(({ key }) => key) }

const agentIn = (step, { agent }) => step === 'open' && agent === 'Grok Build' ? 'Claude Code' : agent

export const FOUND = {
  milk: 'The last carton is empty on Tuesday.',
  beans: 'Nine sacks stand behind the door.',
  cups: 'Forty are chipped and must go.',
}

export const teamStep = prompt => (prompt.includes(WOKEN) ? 'woken' : TEAM.exec(prompt)?.[1] ?? null)

export function partStep(prompt) {
  const [, name, stays] = PART.exec(prompt) ?? []
  return name ? { name, stays: !!stays } : null
}

export const heard = prompt => [...prompt.slice(prompt.indexOf(WOKEN)).matchAll(LINE)].map(([all, , , words]) => [all.split('\n', 1)[0], words].filter(Boolean).join(' '))

const taskOf = ({ key }, stays) => ({ key, task: `Count what is left and say it in one sentence. [stand-in:part:${key}${stays ? ',stays' : ''}]` })

const forever = () => new Promise(() => setInterval(() => {}, 1000))

async function lead(step, use, prompt, log) {
  if (step === 'woken') return `Together: ${heard(prompt).join(' ')}`
  if (!Object.hasOwn(TEAMS, step)) throw new Error(`it has no team "${step}", only ${Object.keys(TEAMS).join(', ')}`)
  const subagents = PARTS.map(part => ({ title: part.title, agent: agentIn(step, part), computer: part.computer, ...taskOf(part, TEAMS[step].includes(part.key)) }))
  log({ team: 'calls' })
  const answer = await use('start_subagent', { subagents })
  if (!answer.startsWith(`Started ${PARTS.length} of ${PARTS.length}.`)) throw new Error(answer)
  return step === 'held' ? forever() : 'I asked three sub-agents to count, and I go on when they are done.'
}

export const doTeam = (step, prompt, args, report) => runTools(args, report, use => lead(step, use, prompt, report.log))

export async function doPart({ name, stays }) {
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
