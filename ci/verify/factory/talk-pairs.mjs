import { randomBytes, randomInt } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { AGENTS, worksOn } from '../../../runner/agents.mjs'
import { askText, laterText, slowText, togetherText, toldText } from './talk.mjs'

const OVER = new Set(['done', 'failed', 'stopped', 'lost', 'waiting_input'])
const LOOK_EVERY_MS = 250
const TURN_MS = 90_000
const GOES_ON_MS = 30_000
const WAITS = 'I go on when the answer is there.'

export const everyAgent = () => Object.keys(AGENTS).filter(id => worksOn(id))

export const roundsOf = agents => agents.map((_, shift) => agents.map((asker, i) => ({ asker, asked: agents[(i + shift) % agents.length] })))

const id = () => `talk-${randomBytes(8).toString('hex')}`

export async function askEveryPair(api, agents = everyAgent()) {
  const call = async (method, path, body) => {
    const { status, data } = await api.json(method, path, body)
    if (status >= 300) throw new Error(`${method} ${path} answered ${status} ${data?.error?.code ?? ''}`.trim())
    return data
  }
  const { computers } = await call('GET', '/machines')
  const placesOf = agent => {
    const places = computers.filter(({ status, agents: here = [] }) => status === 'online' && here.some(one => one.id === agent && !one.problem))
    if (!places.length) throw new Error(`no computer has ${AGENTS[agent].name}`)
    return places
  }
  const ended = async (runId, what) => {
    for (const until = performance.now() + TURN_MS; ; await sleep(LOOK_EVERY_MS)) {
      const { run: now } = await call('GET', `/runs/${runId}`)
      if (now.state === 'done') return now.text
      if (OVER.has(now.state)) throw new Error(`${what} ended as ${now.state}: ${now.error ?? now.question ?? now.text}`)
      if (performance.now() > until) throw new Error(`${what} is still ${now.state} after ${TURN_MS / 1000} seconds: ${now.queuedReason ?? now.text ?? 'no answer yet'}`)
    }
  }
  const begin = async (agent, machine, message, what, sessionId = id()) => {
    const { run } = await call('POST', '/runs', { requestId: id(), sessionId, pick: { agent, machine: machine.id, chosen: true }, message })
    if (run.agent !== agent) throw new Error(`${what} runs on ${run.agent}`)
    return run.id
  }
  const chat = async (agent, machine, message, what) => ended(await begin(agent, machine, message, what), what)
  const askedChats = new Map(await Promise.all(agents.map(async agent => {
    const shop = `${agent}${randomBytes(3).toString('hex')}`
    const boxes = { tea: randomInt(100, 1000), rice: randomInt(1000, 10_000) }
    await chat(agent, placesOf(agent).at(0), toldText(shop, boxes), `the chat of ${AGENTS[agent].name} that is asked`)
    return [agent, { shop, boxes }]
  })))
  const late = async () => {
    const [agent] = agents
    const { shop, boxes } = askedChats.get(agent)
    const what = `the chat of ${AGENTS[agent].name} that asks a slow one`
    const session = id()
    const first = await begin(agent, placesOf(agent).at(-1), slowText(shop), what, session)
    const waits = await ended(first, what)
    if (waits !== WAITS) throw new Error(`${what} said “${waits}”, not “${WAITS}”`)
    for (const until = performance.now() + GOES_ON_MS; ; await sleep(LOOK_EVERY_MS)) {
      const { records } = await call('GET', '/sync/snapshot')
      const [next, ...more] = records.filter(({ id: run, collection, deleted, data }) => collection === 'agentRuns' && !deleted && data.session === session && run !== first)
      if (more.length) throw new Error(`${what} went on ${more.length + 1} times`)
      if (next) {
        const text = await ended(next.id, `${what}, when it goes on`)
        if (text !== laterText(boxes)) throw new Error(`${what} went on with “${text}”, not “${laterText(boxes)}”`)
        return `${AGENTS[agent].name} goes on by itself with an answer that came late`
      }
      if (performance.now() > until) throw new Error(`${what} did not go on within ${GOES_ON_MS / 1000} seconds after its turn`)
    }
  }
  const lateOne = late()
  lateOne.catch(() => {})
  const pairs = []
  for (const round of roundsOf(agents)) {
    pairs.push(...await Promise.all(round.map(async ({ asker, asked }) => {
      const { shop, boxes } = askedChats.get(asked)
      const pair = `${AGENTS[asker].name} asks ${AGENTS[asked].name}`
      const text = await chat(asker, placesOf(asker).at(-1), askText(shop), pair)
      if (text !== togetherText(boxes)) throw new Error(`${pair}: the answer is “${text}”, not “${togetherText(boxes)}”`)
      return pair
    })))
  }
  return [...pairs, await lateOne]
}
