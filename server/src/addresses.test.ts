import assert from 'node:assert/strict'
import { test } from 'node:test'
import { modules } from './modules.ts'
import { Secret } from './platform/index.ts'
import { testApp } from './platform/testing/index.ts'
import { assertSameAddresses, LINES, twoAccounts, WALKS, type Ask } from './testing/addresses.ts'
import { standInComputer } from './testing/standInComputer.ts'

const two = await twoAccounts({ channels: { emailSecret: new Secret('email-secret-0123456789-abcdefghijklmnop') } })
const { app, first, platform, send } = two
platform.config.invitesOpenFor = 'all'
const { headers: device } = await standInComputer(two, first, 'Desk')
const NOBODY = { origin: first.headers['origin'] ?? '', 'content-type': 'application/json' }

const REFUSAL: Readonly<Record<string, readonly string[]>> = {
  'signed-in': ['401 unauthenticated'],
  computer: ['401 device_unauthorized'],
  run: ['401 tools_closed', '401 deck_closed'],
  service: ['401 signature_refused', '404 not_found'],
}
const REFUSALS = new Set(Object.entries(REFUSAL).flatMap(([who, said]) => (who === 'service' ? [] : said)))

const saidTo = async (route: string, headers: Ask['headers']): Promise<string> => {
  const [method = '', path = ''] = route.split(' ')
  const asked = method === 'ALL' ? 'POST' : method
  const { status, text } = await send(asked, { path: path.replace(/^\/api/, '').replace(/:\w+/g, 'none'), ...(headers && { headers }), ...(asked !== 'GET' && { body: {} }) })
  return `${status} ${/"code":"(\w+)"/.exec(text)?.[1] ?? ''}`
}

test('each address of the app has one line in the table, and each line has its address', async t => {
  assertSameAddresses(app)
  const usual = await testApp(modules)
  t.after(() => usual.platform.close())
  assertSameAddresses(usual.app)
})

test('each line says who may call the address and what it answers with', () => {
  for (const { route, who, answers, group } of LINES) {
    assert.ok(who === 'everybody' || who in REFUSAL, `${route}: ${who}`)
    assert.ok(answers, route)
    assert.equal(group in WALKS, who === 'signed-in', `${route}: ${group}`)
  }
})

test('each address answers only the callers its line names', async () => {
  for (const { route, who } of LINES) {
    const heard = await saidTo(route, NOBODY)
    if (who === 'everybody') assert.ok(!REFUSALS.has(heard), `${route} answered ${heard}`)
    else assert.ok(REFUSAL[who]?.includes(heard), `${route} answered ${heard}`)
    if (who !== 'signed-in' && who !== 'everybody') assert.equal(await saidTo(route, first.headers), heard, `${route} with a session`)
    if (who !== 'computer' && who !== 'everybody') assert.equal(await saidTo(route, { ...NOBODY, ...device }), heard, `${route} with a computer’s token`)
  }
})
