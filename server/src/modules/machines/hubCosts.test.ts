import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { text } from 'node:stream/consumers'
import { test } from 'node:test'
import type { AgentId, HubAccount } from '../../../../shared/index.ts'
import { alwaysCosts, covers, mayCost } from './hubCosts.ts'

type Held = HubAccount & { models: string[] | null; also?: string[] }
type Asked = { accounts: Held[]; path: string; model: string }

const HUB = new URL('../../../../runner/hub.mjs', import.meta.url).href
const THE_REAL_HUB = `
import { createServer } from 'node:http'
import { json } from 'node:stream/consumers'
import { createDoor } from ${JSON.stringify(HUB)}
const open = server => new Promise(ok => server.listen(0, '127.0.0.1', () => ok('http://127.0.0.1:' + server.address().port)))
const provider = createServer((req, res) => { req.resume().on('end', () => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(req.headers['x-api-key'] ?? req.headers.authorization.slice(7)))) })
const address = await open(provider)
let accounts
const door = createDoor({ admit: async () => ({ caller: { id: 'c1', name: 'Laptop' }, done() {} }), accounts: () => accounts })
const hub = await open(door.server)
const answers = []
for (const { path, model, ...asked } of await json(process.stdin)) {
  accounts = asked.accounts.map(one => ({ ...one, address, key: one.id }))
  const response = await fetch(hub + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }) })
  answers.push(response.status === 403 ? null : await response.json())
}
console.log(JSON.stringify(answers))
await door.close()
provider.close()
`

async function answeredBy(asked: Asked[]): Promise<(string | null)[]> {
  const child = spawn(process.execPath, ['--input-type=module', '-e', THE_REAL_HUB], { stdio: ['pipe', 'pipe', 'inherit'] })
  child.stdin.end(JSON.stringify(asked))
  return JSON.parse(await text(child.stdout)) as (string | null)[]
}

const costs = (kind: HubAccount['kind'] | null) => kind !== 'local'
const PATHS = { claude: '/v1/messages', codex: '/v1/responses' } satisfies Partial<Record<AgentId, string>>
const FORMS = { claude: 'anthropic', codex: 'responses' }
const NAMES = ['one', 'two', 'three']
const MODELS = [...NAMES, 'nobody-lists-this']

function dice(seed: number) {
  let at = seed
  return (sides: number) => { at = Math.imul(at ^ at >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return (at >>> 8) % sides }
}

test('whenever the real hub would answer a request at a cost and the old hub didn’t, the move had asked, unless the old one has only keys and refused that model', async t => {
  const roll = dice(1073)
  const some = (): Held[] => Array.from({ length: roll(5) }, (_, at) => ({
    id: `a${at}`, label: 'Made up', kind: roll(2) ? 'key' : 'local', form: (['anthropic', 'responses', 'chat'] as const)[roll(9) % 4 % 3]!, on: roll(5) > 0,
    models: roll(2) ? null : NAMES.filter(() => roll(2)), ...(roll(3) === 0 && { also: ['chat'] }),
  }))
  const rounds = Array.from({ length: 250 }, (_, round) => {
    const old = some()
    return { old, next: round % 5 ? some() : old }
  }).flatMap(hubs => (Object.keys(PATHS) as (keyof typeof PATHS)[]).map(agent => ({ ...hubs, agent })))
  const answers = await answeredBy(rounds.flatMap(({ old, next, agent }) => [old, next].flatMap(accounts => MODELS.map(model => ({ accounts, path: PATHS[agent], model })))))
  assert.equal(answers.length, rounds.length * 2 * MODELS.length)
  const seen = { began: 0, asked: 0, quiet: 0 }
  for (const [at, { old, next, agent }] of rounds.entries()) {
    const kinds = (accounts: Held[], from: number) => MODELS.map((_, n) => accounts.find(({ id }) => id === answers[at * 2 * MODELS.length + from + n])?.kind)
    const [was, is] = [kinds(old, 0), kinds(next, MODELS.length)]
    const could = old.filter(one => one.on && one.form === FORMS[agent])
    const onlyKeys = could.length > 0 && could.every(({ kind }) => kind === 'key')
    const asks = mayCost(next, agent, costs).length > 0 && !alwaysCosts(old, agent, costs)
    const began = is.some((kind, n) => kind === 'key' && (was[n] ? was[n] === 'local' : !onlyKeys))
    assert.ok(asks || !began, JSON.stringify({ agent, old, next }))
    if (began) seen.began++
    seen[asks ? 'asked' : 'quiet']++
  }
  t.diagnostic(JSON.stringify(seen))
  assert.ok(seen.began > 40 && seen.quiet > 100 && seen.asked > seen.began)
})

test('a yes covers what is asked about when it names every account of it, in any order, and never an empty question', () => {
  const [one, two, three] = ['one', 'two', 'three'].map(id => ({ id, label: id, kind: 'key', form: 'anthropic', on: true }) as const)
  const yes = { to: 'one', also: ['two'] }
  assert.deepEqual([[one!, two!], [two!, one!], [one!], [two!]].map(asked => covers(yes, asked)), [true, true, true, true])
  assert.deepEqual([[], [three!], [one!, two!, three!]].map(asked => covers(yes, asked)), [false, false, false])
  assert.deepEqual([covers({ to: 'one' }, [one!, two!]), covers({ to: 'one' }, [one!])], [false, true])
})
