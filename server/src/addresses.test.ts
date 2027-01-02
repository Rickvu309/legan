import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Hono } from 'hono'
import { modules } from './modules.ts'
import { Secret, type Env, type Module } from './platform/index.ts'
import { NO_MIGRATIONS, testApp } from './platform/testing/index.ts'
import { assertSameAddresses, isDirect, LINES, twoAccounts, WALKS, type Ask, type Line } from './testing/addresses.ts'
import { AGENTS_HOST } from './testing/standInAgents.ts'
import { standInComputer } from './testing/standInComputer.ts'

const two = await twoAccounts({ channels: { emailSecret: new Secret('email-secret-0123456789-abcdefghijklmnop') } })
const { app, direct, first, send } = two
two.platform.config.invitesOpenFor = 'all'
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

async function agentsLines(at: Hono<Env>, lines: readonly Pick<Line, 'route' | 'who'>[]) {
  const said = async (route: string, headers: Record<string, string> = {}) => {
    const [method = '', path = ''] = route.split(' ')
    const res = await at.request(path.replace(/:\w+/g, 'none'), { method, headers: { host: AGENTS_HOST, 'content-type': 'application/json', ...headers }, ...(method !== 'GET' && { body: '{}' }) })
    return res.status
  }
  for (const { route, who } of lines) {
    const heard = await said(route)
    assert.equal(heard === 401, who === 'agent', `${route} answered ${heard}`)
    assert.equal(await said(route, device), heard, `${route} with a computer’s token`)
    assert.equal(await said(route, { cookie: first.headers['cookie'] ?? '' }), route.startsWith('GET ') ? heard : 403, `${route} with a session`)
  }
}

test('each address of the app has one line in the table, and each line has its address', async t => {
  assertSameAddresses(app, direct)
  const usual = await testApp(modules)
  t.after(() => usual.platform.close())
  assertSameAddresses(usual.app)
})

test('each line says who may call the address and what it answers with', () => {
  for (const { route, who, answers, group } of LINES) {
    assert.ok(who === 'everybody' || (isDirect(route) ? who === 'agent' : who in REFUSAL), `${route}: ${who}`)
    assert.ok(answers, route)
    assert.equal(group in WALKS, who === 'signed-in', `${route}: ${group}`)
  }
})

test('each address answers only the callers its line names', async () => {
  await agentsLines(app, LINES.filter(({ route }) => isDirect(route)))
  for (const { route, who } of LINES.filter(line => !isDirect(line.route))) {
    const heard = await saidTo(route, NOBODY)
    if (who === 'everybody') assert.ok(!REFUSALS.has(heard), `${route} answered ${heard}`)
    else assert.ok(REFUSAL[who]?.includes(heard), `${route} answered ${heard}`)
    if (who !== 'signed-in' && who !== 'everybody') assert.equal(await saidTo(route, first.headers), heard, `${route} with a session`)
    if (who !== 'computer' && who !== 'everybody') assert.equal(await saidTo(route, { ...NOBODY, ...device }), heard, `${route} with a computer’s token`)
  }
})

test('an address for outside agents needs its line, and the line has to be true', async t => {
  const opened: { direct?: Hono<Env> } = {}
  const agents: Module = {
    name: 'agents',
    migrations: NO_MIGRATIONS,
    start: () => ({
      direct(at) {
        opened.direct = at
        at.post('/mcp', c => c.json({}, 401))
        at.post('/oauth/token', c => c.json({}, 400))
        at.post('/oauth/unlisted', c => c.json({}))
      },
    }),
  }
  const { app: served, platform } = await testApp([agents], { mcp: { mode: 'on', host: AGENTS_HOST } })
  t.after(() => platform.close())
  assert.throws(() => assertSameAddresses(app, opened.direct), /have no line [^]*\n {2}POST \/oauth\/unlisted\n/)
  await agentsLines(served, [{ route: 'POST /mcp', who: 'agent' }, { route: 'POST /oauth/token', who: 'everybody' }])
  await assert.rejects(agentsLines(served, [{ route: 'POST /mcp', who: 'everybody' }]), /POST \/mcp answered 401/)
  await assert.rejects(agentsLines(served, [{ route: 'POST /oauth/token', who: 'agent' }]), /POST \/oauth\/token answered 400/)
})
