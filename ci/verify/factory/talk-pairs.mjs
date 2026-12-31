import { randomBytes, randomInt } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { AGENTS, worksOn } from '../../../runner/agents.mjs'
import { askText, togetherText, toldText } from './talk.mjs'

const OVER = new Set(['done', 'failed', 'stopped', 'lost', 'waiting_input'])
const LOOK_EVERY_MS = 250
const TURN_MS = 90_000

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
  const chat = async (agent, machine, message, what) => {
    const { run } = await call('POST', '/runs', { requestId: id(), sessionId: id(), pick: { agent, machine: machine.id, chosen: true }, message })
    if (run.agent !== agent) throw new Error(`${what} runs on ${run.agent}`)
    for (const until = performance.now() + TURN_MS; ; await sleep(LOOK_EVERY_MS)) {
      const { run: now } = await call('GET', `/runs/${run.id}`)
      if (now.state === 'done') return now.text
      if (OVER.has(now.state)) throw new Error(`${what} ended as ${now.state}: ${now.error ?? now.question ?? now.text}`)
      if (performance.now() > until) throw new Error(`${what} is still ${now.state} after ${TURN_MS / 1000} seconds: ${now.queuedReason ?? now.text ?? 'no answer yet'}`)
    }
  }
  const askedChats = new Map(await Promise.all(agents.map(async agent => {
    const shop = `${agent}${randomBytes(3).toString('hex')}`
    const boxes = { tea: randomInt(100, 1000), rice: randomInt(1000, 10_000) }
    await chat(agent, placesOf(agent).at(0), toldText(shop, boxes), `the chat of ${AGENTS[agent].name} that is asked`)
    return [agent, { shop, boxes }]
  })))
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
  return pairs
}
