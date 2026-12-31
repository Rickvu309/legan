import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { gunzipSync } from 'node:zlib'
import { Hono } from 'hono'
import { z } from 'zod'
import { answerTools, HttpError, newId, takesUpTo, tool, type Env, type Module } from '../../platform/index.ts'
import type { ToolsGap } from '../../platform/holders/toolsGap.ts'
import { NO_MIGRATIONS } from '../../platform/testing/index.ts'
import { runs } from './index.ts'
import { createToolSets } from './toolSets.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { LATEST_RUNNER_VERSION } from '../machines/index.ts'
import { CLAUDE, claimedRun, setup, type Setup } from './testing/setup.ts'

type Kept = { gives: boolean; off: boolean; token: string; turns: number; used: { name: string; words: string }[]; heard: Headers[]; missing: ToolsGap[] }

function toolModule(name: string, toolName: string, bytes: number): { module: Module; kept: Kept } {
  const kept: Kept = { gives: true, off: false, token: '', turns: 0, used: [], heard: [], missing: [] }
  const path = `/${name}/tools`
  const made = (each: string, left?: AbortSignal) => tool(each, `Tool of ${name}.`, {
    reads: true,
    input: z.strictObject({ words: z.string() }),
    use: async ({ words }) => {
      kept.used.push({ name: each, words })
      if (words === 'wait' && left) {
        if (!left.aborted) await once(left, 'abort')
        return `${name} was left`
      }
      return words === 'long' ? `${name} says ${'much '.repeat(500)}` : `${name} heard ${words.length}`
    },
  })
  const module: Module = {
    name,
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      use(runs).tools(async () => {
        if (!kept.gives) return null
        kept.token = `${name}_${++kept.turns}`
        return { path: `/api${path}`, token: kept.token, allow: [`mcp__legan__${toolName}`] }
      }, { path: `/api${path}`, tools: [made(toolName).listed], ...(name === 'alpha' && { instructions: 'Start with alpha.' }) }, async (_tx, _run, gap) => void kept.missing.push(gap))
      return {
        routes: app => void app.all(path, takesUpTo(bytes, `Too much for ${name}.`), async c => {
          kept.heard.push(new Headers(c.req.raw.headers))
          if (c.req.header('authorization') !== `Bearer ${kept.token}`) throw new HttpError(401, `${name}_closed`, 'Closed.')
          if (kept.off) throw new HttpError(503, `${name}_off`, 'Off.')
          const reply = await answerTools(await c.req.text(), ['secret_door', toolName].map(each => made(each, c.req.raw.signal)))
          return reply ? c.json(reply) : c.body(null, 202)
        }),
      }
    },
  }
  return { module, kept }
}

const listOf = (name: string, of: string) => tool(name, `Tool of ${of}.`, { reads: true, input: z.strictObject({ words: z.string() }), use: async () => '' }).listed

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
  const { answers, ...tools } = spec.tools!
  assert.deepEqual(tools, { path: '/api/alpha/tools', token: alpha.token, allow: ['mcp__legan__look'] })
  assert.deepEqual(answers?.['tools/list'], { tools: [listOf('look', 'alpha')] })
  assert.equal((answers!['initialize'] as { instructions?: string }).instructions, 'Start with alpha.')
  const { spec: other, beta } = await two({ alpha: false })
  assert.deepEqual({ ...other.tools, answers: null }, { path: '/api/beta/tools', token: beta.token, allow: ['mcp__legan__send'], answers: null })
  assert.ok(!('instructions' in (other.tools!.answers!['initialize'] as object)))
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
  assert.deepEqual(spec.tools?.answers, { initialize: { ...hello.result, protocolVersion: '2025-11-25' }, 'tools/list': result })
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

test('the first messages need no module, so one that is slow, broken or switched off holds up nothing and loses no tool', async () => {
  const { s, spec, alpha, beta } = await two()
  const { token } = joined(spec.tools)
  alpha.off = true
  beta.token = 'beta_newer'
  assert.equal((await ask(s, token, 'initialize')).status, 200)
  const { result } = (await (await ask(s, token, 'tools/list')).json()) as { result: { tools: { name: string }[] } }
  assert.deepEqual([result.tools.map(({ name }) => name), alpha.heard, beta.heard], [['look', 'send'], [], []])
  assert.deepEqual(await codeOf(await use(s, token, 'look', 'x')), [503, 'alpha_off'])
  assert.deepEqual(await codeOf(await use(s, token, 'send', 'x')), [401, 'beta_closed'])
})

const inPieces = (text: string, before: () => Promise<unknown> = async () => {}) => new ReadableStream<Uint8Array>({
  async start(controller) {
    controller.enqueue(new TextEncoder().encode(text.slice(0, 20)))
    await before()
    controller.enqueue(new TextEncoder().encode(text.slice(20)))
    controller.close()
  },
})
const callText = (name: unknown, words: string) => JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: { words } } })
const post = (s: Setup, token: string, body: string | ReadableStream<Uint8Array>, { headers = {}, signal }: { headers?: Record<string, string>; signal?: AbortSignal } = {}) =>
  s.app.request('/api/runs/tools', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers }, body, duplex: 'half', ...(signal && { signal }) } as RequestInit)

test('a call whose run is stopped while its text is still arriving reaches no module', async () => {
  const { s, accountId, run, spec, beta } = await two()
  const { token } = joined(spec.tools)
  assert.equal((await post(s, token, inPieces(callText('send', 'x')))).status, 200)
  assert.deepEqual(await codeOf(await post(s, token, inPieces(callText('send', 'x'), () => s.runs.stop(accountId, run.id)))), [401, 'tools_closed'])
  assert.equal(beta.used.length, 1)
})

test('a key for a run that does not exist or has ended is refused while the call is still arriving, without reading it', async () => {
  const { s, accountId, run, spec, alpha } = await two()
  const { token } = joined(spec.tools)
  const [, mark] = inside(token)
  await s.runs.stop(accountId, run.id)
  for (const each of [token, key(['run_00000000000000000000000000', mark, [['/api/alpha/tools', alpha.token]]])]) {
    let pieces = 0
    const endless = new ReadableStream<Uint8Array>({
      async pull(controller) {
        await setImmediate()
        if (++pieces > 200) return controller.error(new Error('the whole call was read'))
        controller.enqueue(new Uint8Array(1_000))
      },
    })
    assert.deepEqual(await codeOf(await post(s, each, endless)), [401, 'tools_closed'])
    assert.ok(pieces < 10, `${pieces} pieces were read`)
  }
})

test('a call in pieces meets the limit of its module, and a compressed answer arrives whole', async () => {
  const { s, spec, alpha } = await two()
  const { token } = joined(spec.tools)
  assert.equal((await post(s, token, inPieces(callText('look', 'x'.repeat(3_000))))).status, 413)
  assert.equal(alpha.used.length, 0)
  const answer = async (encoding: string) => {
    const res = await post(s, token, callText('send', 'long'), { headers: { 'accept-encoding': encoding } })
    const bytes = new Uint8Array(await res.arrayBuffer())
    return [res.headers.get('content-encoding'), new TextDecoder().decode(res.headers.has('content-encoding') ? gunzipSync(bytes) : bytes)]
  }
  const plain = await answer('identity')
  assert.ok((plain[1]?.length ?? 0) > 2_000)
  assert.deepEqual([plain[0], await answer('gzip')], [null, ['gzip', plain[1]]])
})

test('a module hears when the agent gives up on a call', async () => {
  const { s, spec, beta } = await two()
  const { token } = joined(spec.tools)
  const leave = new AbortController()
  const asked = post(s, token, callText('send', 'wait'), { signal: leave.signal })
  while (!beta.used.length) await setImmediate()
  leave.abort()
  assert.match(await (await asked).text(), /beta was left/)
})

test('a name that is not text is no tool', async () => {
  const { s, spec } = await two()
  const { token } = joined(spec.tools)
  for (const name of [{ toString: null, valueOf: null }, ['look'], 7, null]) {
    const res = await post(s, token, callText(name, 'x'))
    assert.deepEqual([res.status, ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]?.text], [200, 'There is no such tool.'])
  }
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

for (const how of ['leaves the workspace', 'is no longer a member of it']) test(`the key stops working when the person who asked ${how}, and the key of another person goes on`, async () => {
  const [alpha, beta] = [toolModule('alpha', 'look', 2_000), toolModule('beta', 'send', 2_000)]
  const s = await setup({}, [alpha.module, beta.module])
  const [owner, member] = [await testSignIn(s.app, s.platform), await testSignIn(s.app, s.platform)]
  assert.equal((await s.request('POST', '/api/auth/workspace', { headers: owner.headers, body: { name: 'Studio' } })).status, 201)
  const members = membersFor(s.platform.db, owner.accountId)
  await members.allowSeveral()
  await members.join(member.accountId, 'Member')
  const given = async (person: typeof owner, name: string) => {
    const computer = await s.pair(owner.accountId, name, undefined, person.accountId)
    await s.start(owner.accountId, { startedBy: person.accountId, machineId: computer.machineId })
    const [spec] = await s.claim(computer.token)
    const { token } = joined(spec?.tools)
    return { token, set: alpha.kept.token }
  }
  const theirs = await given(member, 'Member desk')
  assert.equal((await use(s, theirs.token, 'look', 'x')).status, 200)
  const own = await given(owner, 'Owner desk')
  if (how === 'leaves the workspace') assert.equal((await s.request('DELETE', `/api/members/${member.accountId}`, { headers: { ...member.headers, 'x-legan-workspace': owner.accountId } })).status, 200)
  else await members.leave(member.accountId)
  const before = alpha.kept.heard.length
  for (const method of ['initialize', 'tools/list']) assert.deepEqual(await codeOf(await ask(s, theirs.token, method)), [401, 'tools_closed'], method)
  assert.deepEqual(await codeOf(await use(s, theirs.token, 'look', 'x')), [401, 'tools_closed'])
  assert.equal(alpha.kept.heard.length, before, 'no module was asked')
  assert.equal((await use(s, own.token, 'look', 'x')).status, 200)
})

const CODEX = { id: 'codex', name: 'Codex', version: '0.180.0' }
const LINUX = 'Ubuntu 24.04'
const LATEST = { agents: [CLAUDE, CODEX] as object[], version: LATEST_RUNNER_VERSION }
const WITHOUT: Record<string, { agent?: 'claude' | 'codex'; os?: string; later?: Partial<typeof LATEST>; needs: ToolsGap }> = {
  'a runner that is too old': { later: { version: '0.2.219' }, needs: { needs: 'legan', version: '0.2.221' } },
  'a Codex that is too old': { later: { agents: [CLAUDE, { ...CODEX, version: '0.138.0' }] }, needs: { needs: 'agent', version: '0.139.0', has: '0.138.0' } },
  'a Codex that is too old for a Mac': { os: 'macOS 15.2', later: { agents: [CLAUDE, { ...CODEX, version: '0.140.0' }] }, needs: { needs: 'agent', version: '0.156.0', has: '0.140.0' } },
  'a Claude Code that is too old': { agent: 'claude', later: { agents: [{ ...CLAUDE, version: '2.1.318' }] }, needs: { needs: 'agent', version: '2.1.319', has: '2.1.318' } },
  'a system that Legan does not know': { os: 'freebsd', needs: { needs: 'system', has: 'freebsd', systems: ['Linux', 'macOS'] } },
  'Codex on Windows': { os: 'Windows 11', needs: { needs: 'system', has: 'Windows', systems: ['Linux', 'macOS'] } },
}

for (const [name, { agent = 'codex', os = LINUX, later, needs }] of Object.entries(WITHOUT)) {
  test(`with ${name} no module makes a key, the computer is told of no tools, and each module learns why`, async () => {
    const [alpha, beta] = [toolModule('alpha', 'look', 2_000), toolModule('beta', 'send', 2_000)]
    const s = await setup({}, [alpha.module, beta.module])
    const { accountId } = await testSignIn(s.app, s.platform)
    s.platform.mayTryWindows(accountId)
    const computer = await s.pair(accountId, 'Desk', os)
    const run = await s.start(accountId, { agent, machineId: computer.machineId })
    const handed = async ({ agents, version }: typeof LATEST) => {
      const [spec] = (await s.poll(computer.token, [], agents, { version })).flatMap(command => (command.type === 'run' ? [command.run] : []))
      assert.equal(spec?.id, run.id)
      return spec
    }
    const first = await handed(LATEST)
    if (later) {
      assert.deepEqual([joined(first.tools).allow.length, alpha.kept.turns, alpha.kept.missing], [2, 1, []])
      s.platform.clock.advance(1000)
    }
    const spec = later ? await handed({ ...LATEST, ...later }) : first
    const made = later ? 1 : 0
    assert.equal('tools' in spec, false)
    assert.deepEqual([alpha.kept.turns, beta.kept.turns, alpha.kept.missing, beta.kept.missing], [made, made, [needs], [needs]])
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
  const both = [toolModule('alpha', 'look', 1000), toolModule('beta', 'look', 1000)].map(({ module }) => module)
  await assert.rejects(setup({}, both), /The tools at \/api\/alpha\/tools and at \/api\/beta\/tools both have one named look\./)
})

test('two sets at one address and a name that computers refuse are turned away as soon as a module gives them', () => {
  const sets = createToolSets({ tx: () => assert.fail('nothing is asked yet') }, { membershipIn: () => assert.fail('nothing is asked yet') })
  const add = (path: string, name: string) => sets.add(async () => null, { path, tools: [{ name }] })
  add('/one', 'look')
  assert.throws(() => add('/one', 'send'), /Two sets of tools are at \/one\./)
  for (const name of ['find-chats', 'Look', 'look2', '']) assert.throws(() => add('/two', name), { message: `The tool ${name} at /two has a name that computers refuse. Use only the letters a to z and _.` })
})

test('no key is made for a run that is not handed out, and none opens it', async () => {
  const { s, spec, alpha } = await two()
  await s.platform.db.query('update runs_runs set lease_hash = null where id = $1', [spec.id])
  const sets = createToolSets(s.platform.db, { membershipIn: () => assert.fail('no one asks yet') })
  for (const name of ['one', 'two']) sets.add(async () => ({ path: `/${name}`, token: name, allow: [] }), { path: `/${name}`, tools: [] })
  await assert.rejects(s.platform.db.tx(tx => sets.provide(tx, { runId: spec.id } as Parameters<typeof sets.provide>[1])), /A run gets its tools before it is handed out\./)
  const guessed = key([spec.id, createHash('sha256').update('tools:null').digest('hex'), [['/api/alpha/tools', alpha.token]]])
  assert.deepEqual(await codeOf(await ask(s, guessed, 'ping')), [401, 'tools_closed'])
})

test('a module that gives a run only some of its tools shows and takes only those, and its rules come only with the tool they are for', async () => {
  for (const names of [['read'], ['read', 'write']]) {
    const tx = { query: async () => ({ rows: [{ lease_hash: 'lease' }] }) } as never
    const sets = createToolSets({ tx: (work: (of: never) => unknown) => work(tx) } as never, { membershipIn: async () => ({}) } as never)
    const app = new Hono<Env>()
    sets.add(async () => ({ path: '/api/one', token: 'one', allow: names.map(name => `mcp__legan__${name}`) }), { path: '/api/one', tools: [{ name: 'read' }, { name: 'write' }], instructions: 'How to write.', instructionsFor: 'write' })
    sets.add(async () => ({ path: '/api/two', token: 'two', allow: ['mcp__legan__send'] }), { path: '/api/two', tools: [{ name: 'send' }] })
    sets.routes(app)
    const given = await sets.provide(tx, { runId: newId('run') } as never)
    assert.deepEqual(given?.allow, [...names, 'send'].map(name => `mcp__legan__${name}`))
    const asked = async (method: string, params: object = {}) => {
      const res = await app.request('/runs/tools', { method: 'POST', headers: { authorization: `Bearer ${given!.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
      return ((await res.json()) as { result: { tools?: { name: string }[]; instructions?: string; content?: { text: string }[] } }).result
    }
    assert.deepEqual((await asked('tools/list')).tools?.map(({ name }) => name), [...names, 'send'])
    assert.equal((await asked('initialize')).instructions, names.includes('write') ? 'How to write.' : undefined)
    if (!names.includes('write')) assert.equal((await asked('tools/call', { name: 'write', arguments: {} })).content?.[0]?.text, 'There is no such tool.')
  }
})
