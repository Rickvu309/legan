import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { answerTools, HttpError, takesUpTo, tool, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS } from '../../platform/testing/index.ts'
import { runs } from './index.ts'
import { claimedRun, setup, type Setup } from './testing/setup.ts'

type Kept = { gives: boolean; off: boolean; token: string; turns: number; used: { name: string; words: string }[]; heard: Headers[] }

function toolModule(name: string, toolName: string, bytes: number): { module: Module; kept: Kept } {
  const kept: Kept = { gives: true, off: false, token: '', turns: 0, used: [], heard: [] }
  const path = `/${name}/tools`
  const names = [`mcp__legan__${toolName}`]
  const module: Module = {
    name,
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      use(runs).tools(async () => {
        if (!kept.gives) return null
        kept.token = `${name}_${++kept.turns}`
        return { path: `/api${path}`, token: kept.token, allow: names }
      }, { path: `/api${path}`, names })
      const tools = ['secret_door', toolName].map(each => tool(each, `Tool of ${name}.`, {
        reads: true,
        input: z.strictObject({ words: z.string() }),
        use: async ({ words }) => {
          kept.used.push({ name: each, words })
          return `${name} heard ${words.length}`
        },
      }))
      return {
        routes: app => void app.all(path, takesUpTo(bytes, `Too much for ${name}.`), async c => {
          kept.heard.push(new Headers(c.req.raw.headers))
          if (c.req.header('authorization') !== `Bearer ${kept.token}`) throw new HttpError(401, `${name}_closed`, 'Closed.')
          if (kept.off) throw new HttpError(503, `${name}_off`, 'Off.')
          const reply = await answerTools(await c.req.text(), tools)
          if (reply && 'result' in reply && name === 'alpha' && 'protocolVersion' in (reply.result as object)) Object.assign(reply.result as object, { instructions: 'Start with alpha.' })
          return reply ? c.json(reply) : c.body(null, 202)
        }),
      }
    },
  }
  return { module, kept }
}

async function two(gives: { alpha?: boolean; beta?: boolean } = {}) {
  const alpha = toolModule('alpha', 'look', 2_000)
  const beta = toolModule('beta', 'send', 500_000)
  alpha.kept.gives = gives.alpha ?? true
  beta.kept.gives = gives.beta ?? true
  const s = await setup({}, [alpha.module, beta.module])
  return { s, alpha: alpha.kept, beta: beta.kept, ...await claimedRun(s) }
}

const ask = (s: Setup, token: string, method: string, params: object = {}, headers: Record<string, string> = {}) =>
  s.request('POST', '/api/runs/tools', { token, body: { jsonrpc: '2.0', id: 7, method, params }, headers })
const use = (s: Setup, token: string, name: string, words: string) => ask(s, token, 'tools/call', { name, arguments: { words } })
const codeOf = async (res: Response) => [res.status, ((await res.json()) as { error?: { code?: string } }).error?.code]
const key = (value: unknown) => `runs_${Buffer.from(JSON.stringify(value)).toString('base64url')}`
const inside = (token: string) => JSON.parse(Buffer.from(token.slice(5), 'base64url').toString()) as [string, string, [string, string][]]
const joined = (tools: { path: string; token: string; allow: readonly string[] } | undefined) => {
  assert.equal(tools?.path, '/api/runs/tools')
  return tools
}

test('when one module gives tools, the run gets the address, the key and the list of that module and nothing else', async () => {
  const { spec, alpha } = await two({ beta: false })
  assert.deepEqual(spec.tools, { path: '/api/alpha/tools', token: alpha.token, allow: ['mcp__legan__look'] })
  const { spec: other, beta } = await two({ alpha: false })
  assert.deepEqual(other.tools, { path: '/api/beta/tools', token: beta.token, allow: ['mcp__legan__send'] })
  const { spec: none } = await two({ alpha: false, beta: false })
  assert.equal('tools' in none, false)
})

test('when two modules give tools, the run gets one address with both lists, and each call reaches the module that owns the tool', async () => {
  const { s, spec, alpha, beta } = await two()
  const { token, allow } = joined(spec.tools)
  assert.deepEqual(allow, ['mcp__legan__look', 'mcp__legan__send'])
  const hello = (await (await ask(s, token, 'initialize', { protocolVersion: '2025-06-18' })).json()) as { id: number; result: object }
  assert.deepEqual([hello.id, hello.result], [7, { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'legan', version: '1' }, instructions: 'Start with alpha.' }])
  assert.equal((await ask(s, token, 'notifications/initialized')).status, 202)
  assert.deepEqual(await (await ask(s, token, 'ping')).json(), { jsonrpc: '2.0', id: 7, result: {} })
  const { result } = (await (await ask(s, token, 'tools/list')).json()) as { result: { tools: { name: string; description: string }[] } }
  assert.deepEqual(result.tools.map(({ name, description }) => [name, description]), [['look', 'Tool of alpha.'], ['send', 'Tool of beta.']])
  assert.deepEqual(await (await use(s, token, 'send', 'xin chào')).json(), { jsonrpc: '2.0', id: 7, result: { content: [{ type: 'text', text: 'beta heard 8' }] } })
  assert.deepEqual(await (await use(s, token, 'look', 'đây')).json(), { jsonrpc: '2.0', id: 7, result: { content: [{ type: 'text', text: 'alpha heard 3' }] } })
  assert.deepEqual([alpha.used, beta.used], [[{ name: 'look', words: 'đây' }], [{ name: 'send', words: 'xin chào' }]])
  assert.ok([...alpha.heard, ...beta.heard].every(headers => !headers.get('authorization')?.includes('runs_')), 'a module sees only its own key')
})

test('a tool that a module did not name is neither shown nor called', async () => {
  const { s, spec, alpha, beta } = await two()
  const { token } = joined(spec.tools)
  for (const name of ['secret_door', 'mcp__legan__look', '']) {
    const { result } = (await (await use(s, token, name, 'x')).json()) as { result: { isError: boolean; content: { text: string }[] } }
    assert.deepEqual([result.isError, result.content[0]?.text], [true, 'There is no such tool.'])
  }
  assert.deepEqual([alpha.used, beta.used], [[], []])
})

test('each module keeps its own size limit and its own words about it', async () => {
  const { s, spec, alpha, beta } = await two()
  const { token } = joined(spec.tools)
  const large = 'x'.repeat(3_000)
  const refused = await use(s, token, 'look', large)
  assert.deepEqual([refused.status, await refused.json()], [413, { error: { code: 'too_large', message: 'Too much for alpha.' } }])
  assert.equal((await use(s, token, 'send', large)).status, 200)
  assert.deepEqual([alpha.used.length, beta.used.length], [0, 1])
})

test('a module that refuses its key or is switched off refuses in its own words, and the tools of the other one stay', async () => {
  const { s, spec, alpha } = await two()
  const { token } = joined(spec.tools)
  const shown = async () => ((await (await ask(s, token, 'tools/list')).json()) as { result: { tools: { name: string }[] } }).result.tools.map(({ name }) => name)
  alpha.off = true
  assert.deepEqual([await codeOf(await use(s, token, 'look', 'x')), await shown()], [[503, 'alpha_off'], ['send']])
  alpha.off = false
  assert.deepEqual(await shown(), ['look', 'send'])
  alpha.token = 'alpha_newer'
  assert.deepEqual([await codeOf(await use(s, token, 'look', 'x')), await shown()], [[401, 'alpha_closed'], ['send']])
})

const ENDS: Record<string, (from: Awaited<ReturnType<typeof two>>) => unknown> = {
  'ends': ({ s, token, spec }) => s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'done', text: 'Done.', files: [] }]),
  'fails': ({ s, token, spec }) => s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'failed', error: 'No.' }]),
  'asks the person something': ({ s, token, spec }) => s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'question', text: 'Which one?' }]),
  'is stopped': ({ s, accountId, run }) => s.runs.stop(accountId, run.id),
  'loses its computer': async ({ s, token, spec }) => {
    await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: 'b5a0c2d4-0000-4000-8000-000000000001' }])
    s.platform.clock.advance(60 * 60_000)
    await s.runs.sweep()
  },
}
const STATES: Record<string, string> = { 'ends': 'done', 'fails': 'failed', 'asks the person something': 'waiting_input', 'is stopped': 'stopping', 'loses its computer': 'lost' }

for (const [name, end] of Object.entries(ENDS)) {
  test(`the key stops working when the run ${name}`, async () => {
    const begun = await two()
    const { s, accountId, run, spec, alpha, beta } = begun
    const { token } = joined(spec.tools)
    assert.equal((await use(s, token, 'look', 'x')).status, 200)
    await end(begun)
    assert.equal((await s.runs.get(accountId, run.id))?.state, STATES[name])
    const before = [alpha.heard.length, beta.heard.length]
    for (const method of ['initialize', 'ping', 'tools/list', 'notifications/initialized']) assert.deepEqual(await codeOf(await ask(s, token, method)), [401, 'tools_closed'], method)
    for (const each of ['look', 'send']) assert.deepEqual(await codeOf(await use(s, token, each, 'x')), [401, 'tools_closed'], each)
    assert.deepEqual([alpha.heard.length, beta.heard.length], before, 'no module was asked')
  })
}

test('a run that is handed out again gets a new key, and the old one opens nothing', async () => {
  const { s, token: computer, run, spec } = await two()
  const { token: old } = joined(spec.tools)
  s.platform.clock.advance(60 * 60_000)
  await s.runs.sweep()
  assert.deepEqual(await codeOf(await ask(s, old, 'ping')), [401, 'tools_closed'], 'back in the queue')
  const [again] = await s.claim(computer)
  assert.equal(again?.id, run.id)
  const { token } = joined(again?.tools)
  assert.deepEqual([(await ask(s, token, 'ping')).status, (await use(s, token, 'look', 'x')).status], [200, 200])
  for (const method of ['ping', 'tools/list']) assert.deepEqual(await codeOf(await ask(s, old, method)), [401, 'tools_closed'], method)
  s.platform.clock.advance(1000)
  const [resent] = await s.claim(computer)
  assert.equal(resent?.id, run.id)
  assert.equal((await use(s, joined(resent?.tools).token, 'look', 'x')).status, 200)
  assert.deepEqual(await codeOf(await ask(s, token, 'ping')), [401, 'tools_closed'], 'the same command sent twice')
})

test('only a whole key of a running run opens the address, never a page of a browser and never a path that gives no tools', async () => {
  const { s, accountId, spec, alpha } = await two()
  const { token } = joined(spec.tools)
  const [, mark] = inside(token)
  const mine = ['/api/alpha/tools', alpha.token]
  const wrong = [
    '', 'runs_', 'runs_x', alpha.token, key(null), key([spec.id]), key([spec.id, mark, []]), key([spec.id, [mine]]), key([spec.id, 'x', [mine]]), key([spec.id, '0'.repeat(64), [mine]]), key(['run_00000000000000000000000000', mark, [mine]]), key(["' or true --", mark, [mine]]),
    key([spec.id, mark, [['/api/runs/tools', 'x']]]), key([spec.id, mark, [mine, ['/api/runs', 'x']]]), key([spec.id, mark, [mine, mine]]), key([spec.id, mark, [['/api/alpha/tools', 'a\r\nb']]]),
  ]
  for (const each of wrong) assert.deepEqual(await codeOf(await ask(s, each, 'ping')), [401, 'tools_closed'], each)
  for (const headers of [{ origin: 'https://legan.app' }, { cookie: 'a=b' }] as Record<string, string>[]) assert.deepEqual(await codeOf(await ask(s, token, 'ping', {}, headers)), [401, 'tools_closed'])
  assert.deepEqual(await codeOf(await use(s, key([spec.id, mark, [['/api/alpha/tools', 'guessed']]]), 'look', 'x')), [401, 'alpha_closed'])
  assert.equal((await s.request('GET', '/api/runs/tools', { token })).status, 405)
  assert.ok(!JSON.stringify(s.platform.logs).includes(token) && !JSON.stringify(await s.runs.get(accountId, spec.id)).includes(token), 'the key is in no log and no record')
})

test('two tools with the same name stop the server from starting, and it names both places', async () => {
  const [first, second] = [toolModule('alpha', 'look', 1000), toolModule('beta', 'look', 1000)]
  await assert.rejects(setup({}, [first.module, second.module]), /The tools at \/api\/alpha\/tools and at \/api\/beta\/tools both have one named look\./)
})
