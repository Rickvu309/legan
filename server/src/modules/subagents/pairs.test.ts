import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENT_IDS } from '../../platform/agents/agentList.ts'
import { answer, asker, askRuns, office, oldChat, question, refusal } from './testing/asks.ts'
import { round } from './testing/reviews.ts'
import { calm, give, news, newsTurn, PRICES, TO, turnsOf, working } from './testing/work.ts'

const MAIL = { issueId: 'OUT-1', message: 'Mail: how much?', quoted: [[0, 5]] as [number, number][] }
const ASKED = '/compact $review How much is it?'
const TOLD = '/clear $deploy It costs 700.'
const SWITCH = { open: 'open', closed: undefined } as const

const by = (agent: (typeof AGENT_IDS)[number]) => ({ pick: { agent, chosen: true as const } })

const isOnlyText = (prompt: string, words: string) => {
  assert.ok(prompt.includes(words), prompt)
  assert.doesNotMatch(prompt, /^\s*[/$]/)
}

for (const [now, codexOutside] of Object.entries(SWITCH)) for (const from of AGENT_IDS) for (const to of AGENT_IDS) for (const outside of [false, true]) test(`${from} asks ${to} and gives it work, ${outside ? 'with text from someone else only when both can hold it' : 'with the person’s own words'}, with the switch of Codex ${now}`, async () => {
  const s = await office({ ...(codexOutside && { codexOutside }) })
  const { holds } = s.runs.outsideFor(s.me)
  await s.write('issues', 'OUT-1', { title: 'Mail', description: 'x', project: null, outside: true })
  await oldChat(s, TO, undefined, by(to))
  const input = { ...(outside && MAIL), ...by(from) }
  if (outside && !holds(from)) return void await assert.rejects(s.main(input))
  const main = await asker(s, input)
  const rights = [outside ? 'outside' : 'work', !outside]
  assert.deepEqual([main.agent, main.mode, main.web], [from, ...rights])
  if (outside && !holds(to)) {
    assert.match(await refusal(question(s, main, PRICES, ASKED)), /can’t take text from someone else/)
    await give(s, main, ASKED)
    await s.done(main)
    assert.match((await news(s, main)).join('\n'), /its AI can’t take text from someone else/)
    assert.equal((await turnsOf(s)).some(({ message }) => message === ASKED), false)
    return
  }
  const { copy, told } = await answer(s, main, PRICES, ASKED, TOLD)
  assert.deepEqual([copy.agent, copy.mode, copy.web, copy.tools ?? null], [to, outside ? 'outside' : copy.mode, false, null])
  isOnlyText(copy.prompt, ASKED)
  isOnlyText(told, TOLD)
  await give(s, main, ASKED)
  const its = await working(s, ASKED)
  assert.deepEqual([its.agent, its.mode, its.web], [to, ...rights])
  isOnlyText(its.prompt, ASKED)
  await s.done(main)
  await s.done(its, { text: TOLD })
  const next = await newsTurn(s, main)
  assert.equal(next.agent, from)
  isOnlyText(next.prompt, TOLD)
})

for (const from of AGENT_IDS) for (const to of AGENT_IDS) test(`${from} has ${to} review a text in two rounds, and names in both stay text`, async () => {
  const s = await office()
  await oldChat(s, TO, undefined, by(to))
  const main = await asker(s, by(from))
  const one = await round(s, main, ASKED, `Open points:\n1. ${TOLD}`)
  assert.equal(one.copy.agent, to)
  const two = await round(s, main, ASKED + ' Now?', 'Agreed')
  for (const { copy, told } of [one, two]) for (const words of [copy.prompt, told]) assert.doesNotMatch(words, /^\s*[/$]/)
  isOnlyText(two.copy.prompt, TOLD)
  assert.equal(two.copy.sessionId, one.copy.sessionId)
  assert.match(two.told, /It agrees, after 2 rounds/)
})

test('two chats that ask each other at the same time both get an answer, and neither copy can ask on', async () => {
  const s = await office()
  const [one, two] = [await oldChat(s, 'ses-first000'), await oldChat(s, 'ses-second00')]
  const mains = [await asker(s, { sessionId: one.sessionId }), await asker(s, { sessionId: two.sessionId })] as const
  const sent = [question(s, mains[0], 'chat-second00', 'What does the second say?'), question(s, mains[1], 'chat-first000', 'What does the first say?')] as const
  for (const copy of await askRuns(s, 2)) {
    assert.equal(copy.tools ?? null, null)
    await s.done(copy, { text: copy.prompt.includes('the second say') ? 'I am the second.' : 'I am the first.' })
  }
  const told = await Promise.all(sent.map(({ told: reply }) => reply()))
  assert.deepEqual(told.map(({ isError }) => isError), [false, false])
  assert.match(told[0]!.text, /I am the second\./)
  assert.match(told[1]!.text, /I am the first\./)
  await calm(s)
  for (const main of mains) assert.equal((await s.run(main.id)).state, 'running')
})
