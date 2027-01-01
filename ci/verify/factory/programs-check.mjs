import { AGENTS } from '../../../runner/agents.mjs'
import { answerOf, callTo, checkPrograms, id, MAINS, OWN } from './programs-bench.mjs'
import { WOKEN } from './team.mjs'
import { until } from './team-server.mjs'

const TURN_MS = 180_000
const OVER = new Set(['done', 'failed', 'stopped', 'lost', 'waiting_input'])

function nameIn(text) {
  const main = /\[main:([\w-]+)\]/.exec(text)?.[1]
  return main ? `${main}-${text.includes(WOKEN) ? 'woken' : 'main'}` : /\[part:([\w-]+)\]/.exec(text)?.[1]
}

async function act({ call, computer, models, plan, own, row }) {
  const chats = []
  for (const main of MAINS) {
    const others = MAINS.filter(agent => agent !== main).map(agent => ({ name: `${main}-${agent}`, agent, as: AGENTS[agent].name, model: models[agent], at: plan }))
    const parts = [...others, { name: `${main}-own`, agent: OWN.agent, as: OWN.name, model: OWN.model, at: own }]
    for (const part of parts) part.state = await part.at.add(part.name, part.agent)
    const asks = parts.map(({ name, as, model }) => ({ key: name, title: `Look at ${name}`, task: `Say what you know. [part:${name}]`, agent: as, model }))
    const first = await plan.add(`${main}-main`, main, { steps: [callTo('start', 'start_subagent', { subagents: asks })] })
    const next = await plan.add(`${main}-woken`, main)
    const session = id()
    const { run } = await call('POST', '/runs', { requestId: id(), sessionId: session, pick: { agent: main, machine: computer.id, chosen: true }, message: `Ask ${parts.map(({ as, model }) => `${as} with ${model}`).join(', ')}. [main:${main}]` })
    chats.push({ main, parts, first, next, session, run: run.id })
  }
  await Promise.all(chats.map(async ({ main, parts, first, next, session, run }) => {
    const { name } = AGENTS[main]
    let runs = []
    const over = await until(async () => {
      const { records } = await call('GET', '/sync/snapshot')
      const ids = records.filter(({ collection, deleted, data }) => collection === 'agentRuns' && !deleted && data.session === session).map(({ id: one }) => one)
      runs = await Promise.all([...new Set([run, ...ids])].map(async one => (await call('GET', `/runs/${one}`)).run))
      return runs.every(({ state }) => OVER.has(state)) && (runs.length > 1 || runs[0].state !== 'done' || !first.answers.start?.includes('Started'))
    }, `${name} to go on`, TURN_MS).catch(error => error.message)
    const told = runs.map(({ state, text, error, queuedReason }) => ({ state, text, error, queuedReason }))
    row(`${name} starts three sub-agents with one call`, !!first.answers.start?.includes('Started 3 of 3.'), { answer: first.answers, asked: first.bodies.length, told, over })
    for (const { as, model, state } of parts) {
      const used = state.bodies.map(body => JSON.parse(body).model)
      row(`${name} → ${as}: works with ${model} at its own place`, used.length > 0 && used.every(one => one === model), { used, told })
    }
    const heard = next.bodies[0] ?? ''
    const [answers, others] = [parts.map(({ name: one }) => answerOf(one)), runs.filter(({ id: one }) => one !== run)]
    row(`${name} gets the three results in its next turn, and goes on once`, others.length === 1 && others[0].state === 'done' && others[0].text === answerOf(`${main}-woken`) && answers.every(one => heard.includes(one)) && !first.bodies.some(body => answers.some(one => body.includes(one))), { told, missing: answers.filter(one => !heard.includes(one)), over })
  }))
  row('every request went to the place that its sub-agent was given', !plan.lost.length && !own.lost.length, { plan: plan.lost, own: own.lost })
}

await checkPrograms({ about: 'The check of sub-agents with the real programs', nameIn, least: MAINS.length * 5 + 1 }, act)
process.exit()
