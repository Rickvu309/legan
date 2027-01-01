import { AGENTS } from '../../../runner/agents.mjs'
import { callTo, checkPrograms, id, OWN } from './programs-bench.mjs'
import { until } from './team-server.mjs'

const PAIRS = [['grok', 'claude'], ['claude', 'codex'], ['codex', 'grok'], ['codex', 'own']]
const TURN_MS = 180_000
const OVER = new Set(['done', 'failed', 'stopped', 'lost', 'waiting_input'])
const POINTS = ['1. The price is missing: “for ever” is no price.', '2. The day is missing.']
const OPEN = `I read all of it.\n\nOpen points:\n${POINTS.join('\n')}`
const AGREED = 'Both points are solved.\n\nAgreed'
const LONG = Array.from({ length: 120 }, (_, i) => `${i + 1}. Kệ số ${i + 1}: "${i * 7}" boxes at $${i} each, \`as is\`; 50 % <b>today</b> \\ until sold & paid.`).join('\n')
const FIRST = `The offer.\n\n${LONG}\n\nThis is its last line.`
const SECOND = `The offer, now with a price and a day.\n\n${LONG}\n\nPrice: 700 €. Day: 3 May.\nTo 1: it has a price now. To 2: it has a day now.`

const nameOf = session => `chat-${session.replace(/[^a-z0-9]/g, '').slice(-8)}`
const textsIn = value => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : []
const holds = (body, ...texts) => !!body && texts.every(text => textsIn(JSON.parse(body)).some(one => one.includes(text)))

function nameIn(text) {
  const pair = /\[pair:([\w-]+)\]/.exec(text)?.[1]
  const round = [...text.matchAll(/This is a review, round (\d) of/g)].at(-1)?.[1]
  return pair ? `${pair}-${round ? `round-${round}` : 'asks'}` : /\[keeps:([\w-]+)\]/.exec(text)?.[1]
}

async function act({ call, computer, models, plan, own, row }) {
  const asked = {
    ...Object.fromEntries(['claude', 'codex', 'grok'].map(agent => [agent, { agent, as: AGENTS[agent].name, at: plan, pick: { agent, model: models[agent] } }])),
    own: { agent: OWN.agent, as: OWN.name, at: own, pick: null },
  }
  const { records } = await call('GET', '/sync/snapshot')
  const address = records.find(({ collection, deleted, data }) => collection === 'aiSources' && !deleted && data.name === OWN.name)?.data
  if (!address) throw new Error('The page has no own address.')
  asked.own.pick = { source: address.source, model: OWN.model }

  const start = async (session, pick, message) => (await call('POST', '/runs', { requestId: id(), sessionId: session, pick: { ...pick, machine: computer.id, chosen: true }, message })).run.id
  const over = async (run, what) => {
    let now
    return until(async () => OVER.has((now = (await call('GET', `/runs/${run}`)).run).state) && now, what, TURN_MS).catch(error => ({ ...now, late: error.message }))
  }
  const told = ({ state, text, error, queuedReason, late }) => ({ state, text, error, queuedReason, late })

  const kept = {}
  for (const [key, { agent, as, at, pick }] of Object.entries(asked)) {
    await at.add(`${key}-keeps`, agent, { text: `I keep it in mind, says ${key}.` })
    const session = id()
    const run = await over(await start(session, pick, `An offer needs a price and a day. [keeps:${key}-keeps]`), `the chat with ${as}`)
    if (run.state !== 'done') throw new Error(`The chat with ${as} is not done: ${JSON.stringify(told(run))}`)
    kept[key] = session
  }

  for (const [asker, key] of PAIRS) {
    const [pair, chat, { agent, as, at }] = [`${asker}-${key}`, nameOf(kept[key]), asked[key]]
    const [one, two] = [await at.add(`${pair}-round-1`, agent, { text: OPEN }), await at.add(`${pair}-round-2`, agent, { text: AGREED })]
    const review = (step, message) => callTo(step, 'message_chat', { messages: [{ chat, message, kind: 'review' }] })
    const asks = await plan.add(`${pair}-asks`, asker, { steps: [review('first', FIRST), review('second', SECOND)], text: `We agree, says ${pair}.` })
    const session = id()
    const run = await over(await start(session, asked[asker].pick, `Let @${chat} review the offer until you agree. [pair:${pair}]`), `${pair} to end`)
    const { talks = [] } = await call('GET', `/subagents/chats/${session}`).catch(error => ({ talks: [error.message] }))
    const what = `${as} reviews for ${AGENTS[asker].name}`
    const seen = { run: told(run), answers: asks.answers, talks }
    row(`${what}: the text arrives whole`, holds(one.bodies[0], FIRST) && !holds(one.bodies[0], SECOND), { ...seen, asked: one.bodies.length })
    row(`${what}: its two open points come from its own answer`, /Round 1 of 5\. Open: 1 and 2\./.test(asks.answers.first) && asks.answers.first.includes('The day is missing.'), seen)
    row(`${what}: round 2 reaches the same talk, with its points`, holds(two.bodies[0], FIRST, SECOND, OPEN, 'You left points open before.', POINTS.join('\n')), { ...seen, asked: two.bodies.length })
    row(`${what}: it agrees after 2 rounds, and the chat that asked goes on and ends its turn`, asks.answers.second?.includes('It agrees, after 2 rounds.') && run.state === 'done' && run.text === `We agree, says ${pair}.` && talks.length === 1 && talks[0].state === 'agreed' && talks[0].round === 2, seen)
  }
  row('every request went to the place of its chat', !plan.lost.length && !own.lost.length, { plan: plan.lost, own: own.lost })
}

await checkPrograms({ about: 'The check of reviews with the real programs', nameIn, least: PAIRS.length * 4 + 1 }, act)
process.exit()
