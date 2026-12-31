import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { siteStepProblems } from '../remote/site.mjs'
import { appsOf } from './core/drive.mjs'
import { readForward } from './core/forward.mjs'
import { daytimeZone, forAgent, parseStep, parseSteps, readSteps } from './core/steps.mjs'
import { botStep, doTurn, messageOf, nowOf } from './factory/bot.mjs'

const folder = join(import.meta.dirname, 'walk')
const files = readdirSync(folder).filter(name => name.endsWith('.steps'))
const linesOf = name => readSteps(join(folder, name))

test('every file of the walk parses for the stand-in and for a real agent, on a local stack and on the live site', () => {
  assert.equal(files.length, 18)
  for (const name of files) for (const real of [false, true]) for (const live of [false, true]) assert.ok(parseSteps(forAgent(linesOf(name), real, live)).length > 3, name)
})

test('every mail that the walk forwards is there, with a subject and a text', () => {
  const forwards = files.flatMap(name => parseSteps(forAgent(linesOf(name), true))).filter(step => step.verb === 'email-forward')
  assert.ok(forwards.length > 0)
  for (const { file } of forwards) {
    assert.ok(existsSync(join(import.meta.dirname, '../..', file)), file)
    const { subject, text } = readForward(join(import.meta.dirname, '../..', file))
    assert.match(subject, /^FW: /)
    assert.match(text.trimStart(), /^_+\nFrom: /)
  }
})

test('the Lab file runs signed out on the public page', () => {
  assert.deepEqual(siteStepProblems(linesOf('lab.steps'), parseStep), [])
})

const PROMPT = `Rules.

Now, as of 09:00:
<<<MATERIAL 0011 the person’s work>>>
Done lately
- ISS-7 Delivery dates: Open the result
<<<END 0011>>>

Earlier in this conversation, oldest first:
Person, 08:59, message ent_old:
  [stand-in:bot:waiting] What is waiting for me?

Answer these now. It is 09:00.
Person, 09:00, message ent_new:
  [stand-in:bot:shorter] [stand-in:memo] Make the memo shorter`

test('a conversation turn takes the step of the newest message, and only when it holds the conversation’s tools', () => {
  assert.equal(botStep(PROMPT, 'mcp__legan__find_records mcp__legan__continue_work'), 'shorter')
  assert.equal(botStep(PROMPT, undefined), null)
  assert.equal(botStep(PROMPT, 'mcp__legan__suggest_text'), null)
  assert.equal(messageOf(PROMPT), 'ent_new')
  assert.equal(nowOf(PROMPT), 'Done lately\n- ISS-7 Delivery dates: Open the result')
})

async function turnOn(step, prompt) {
  const used = []
  const server = createServer(async (req, res) => {
    let text = ''
    for await (const chunk of req) text += chunk
    const { id, method, params } = JSON.parse(text)
    if (method === 'tools/call') used.push(params)
    res.writeHead(id ? 200 : 202, { 'content-type': 'application/json' })
    res.end(id ? JSON.stringify({ id, result: method === 'tools/list' ? { tools: [] } : { content: [{ text: 'Noted.' }] } }) : '')
  })
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  const folder = mkdtempSync(join(tmpdir(), 'legan-walk-'))
  const config = join(folder, 'tools.json')
  writeFileSync(config, JSON.stringify({ mcpServers: { legan: { url: `http://127.0.0.1:${server.address().port}/tools`, headers: {} } } }))
  const said = []
  let code = null
  await doTurn(step, prompt, ['--mcp-config', config, '--allowedTools', 'mcp__legan__continue_work'], { out: message => said.push(message), end: given => { code = given } })
  rmSync(folder, { recursive: true, force: true })
  server.closeAllConnections()
  await new Promise(ok => server.close(ok))
  return { used, code, answer: said.at(-1).result }
}

test('“shorter” gives the newest message to the one item in “Now”, and stops when there are two', async () => {
  const one = await turnOn('shorter', PROMPT)
  assert.deepEqual(one.used, [{ name: 'continue_work', arguments: { item: 'ISS-7', messages: ['ent_new'] } }])
  assert.deepEqual([one.code, one.answer], [0, 'You mean the memo on ISS-7.'])
  const two = await turnOn('shorter', PROMPT.replace('- ISS-7', '- ISS-8 Another: Open the result\n- ISS-7'))
  assert.deepEqual([two.used, two.code], [[], 1])
  assert.match(two.answer, /names 2 items, not one/)
})

test('“waiting” answers with the lines of “Now”', async () => {
  const { answer, code } = await turnOn('waiting', PROMPT)
  assert.equal(code, 0)
  assert.match(answer, /- ISS-7 Delivery dates: Open the result/)
})

test('a drive of the live site names its other addresses, by the names the steps know', () => {
  assert.equal(appsOf(), null)
  assert.deepEqual(appsOf(['office=https://office.legan.test/', 'factory=https://factory.legan.test']), { office: 'https://office.legan.test', factory: 'https://factory.legan.test' })
  for (const wrong of ['office', 'site=https://legan.test', 'shop=https://shop.legan.test', 'office=ftp://x']) assert.throws(() => appsOf([wrong]), /reads as <name>=<origin>/)
})

test('a walk that waits for a notice is in daytime at every hour, summer and winter', () => {
  for (const month of [0, 6]) for (let hour = 0; hour < 24; hour++) {
    const now = new Date(Date.UTC(2026, month, 5, hour, 59))
    const zone = daytimeZone(now)
    const local = Number(now.toLocaleString('en-US', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' }))
    assert.ok(local >= 8 && local < 20, `${now.toISOString()} is ${local} in ${zone}`)
    assert.deepEqual(forAgent(['find button Time zone: {daytime-zone}'], true, false, zone), [`find button Time zone: ${zone}`])
  }
})

test('on the live site every signed-in file starts at legan.app and goes to the address of its product before it opens a page', () => {
  const signedOut = ['home.steps', 'lab.steps', 'conversation.steps', 'sign-in-and-out.steps']
  for (const name of files.filter(file => !signedOut.includes(file))) {
    const verbs = parseSteps(forAgent(linesOf(name), true, true))
    const first = verbs.findIndex(({ verb }) => ['open', 'go'].includes(verb))
    assert.deepEqual(verbs.slice(0, first).filter(({ verb }) => verb === 'address').map(({ at }) => at), [name.startsWith('quickstart-factory-') ? 'factory' : 'office'], name)
  }
})
