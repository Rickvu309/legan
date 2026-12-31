import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentStep, Block, Blueprint, FactorySuggestion, Requirement, SpecRevision, SpecVersionContent, SpecVersionPage, TextAuthor } from '../../../../shared/index.ts'
import { setupAgent } from './testing/agent.ts'
import { CRITERIA } from './testing/bench.ts'

const step = (id: string, name: string): AgentStep => ({ by: `person-of-${id}`, agent: { id, name } })
const FIRST = step('one', 'First')
const SECOND = step('two', 'Second')
const OTHER = step('three', 'Third')
const CLAUDE: AgentStep = { by: 'one-person', agent: { id: 'claude', name: 'Claude Code' } }
const CODEX: AgentStep = { by: 'one-person', agent: { id: 'codex', name: 'Codex' } }
const edited = (textBy: TextAuthor): TextAuthor => ({ ...textBy, edited: true })
const block = (id: string, text: string): Block => ({ id, type: 'p', text })
const BODY = [block('p1', 'Clients pay late because nobody tells them.'), block('p2', 'Finance writes each email by hand.')]
const NEW = [block('n1', 'Send one message three days before the invoice is due.'), block('n2', 'Stop when money arrives.')]

type Change = FactorySuggestion['changes'][number] extends infer One ? (One extends unknown ? Omit<One, 'id' | 'state' | 'decidedAt'> : never) : never

const adds = (after: Block, follows: string | null): Change => ({ part: 'body', before: null, after, follows })
const swaps = (before: Block, after: Block | null): Change => ({ part: 'body', before, after, follows: null })
const whole = (before: readonly Block[], [first, second]: readonly Block[]): Change[] => [...before.map(one => swaps(one, null)), adds(first!, null), adds(second!, first!.id)]
const CRITERION: Change = { part: 'criteria', before: null, after: { id: 'c9', text: 'Nobody gets two.' }, follows: null }
const entitled = (before: string, after: string): Change => ({ part: 'title', before, after })

const both = (name: string) => [{ suggestion: `${name}-1` }, { suggestion: `${name}-2` }]

async function suggesting() {
  const t = await setupAgent()
  let writes = 0
  const seed = async (collection: string, id: string, op: 'put' | 'patch', data: object) => {
    const [kept] = await t.records.mutate<string>(t.person.accountId, 'server:factory', [{ mutationId: `factory:seed-${++writes}`, collection, id, op, data: { ...data } }])
    assert.equal(kept?.status, 'applied')
  }
  const suggest = async (id: string, from: AgentStep | undefined, more: Partial<Omit<FactorySuggestion, 'changes'>> & { changes?: Change[] }) => {
    const { changes = [], ...rest } = more
    const at = t.platform.clock.now().toISOString()
    const made: FactorySuggestion = {
      id, project: 'portal', session: null, run: null, ...(from && { from }), kind: 'requirement', of: t.requirementId, why: 'It was unclear.', state: 'open', record: null, made: null, at, updatedAt: at, decidedAt: null,
      ...rest, changes: changes.map((change, n) => ({ ...change, id: `${id}-${n}`, state: 'open', decidedAt: null })),
    }
    await seed('factorySuggestions', id, 'put', made)
  }
  const accept = async (decision: string, items: Parameters<typeof t.decide>[1]) => {
    const { body } = await t.decide('accept', items, decision)
    assert.deepEqual([...new Set(body.results.map(one => one.outcome))], ['accepted'])
  }
  const versions = async () => (await t.call<SpecVersionPage>(t.person, 'GET', `/factory/versions/${t.requirementId}`)).body.versions.map(({ reason, by, agent, acceptedBy, textBy }) => ({ reason, by, agent, acceptedBy, textBy }))
  const write = (textBy: AgentStep | undefined, more: object = {}) => seed('requirements', t.requirementId, 'patch', { title: 'Remind clients', body: BODY, criteria: CRITERIA, textBy: textBy ?? null, ...more })
  const accepted = ({ by, agent }: AgentStep, textBy?: TextAuthor) => ({ reason: 'suggestion', by, agent, acceptedBy: t.person.accountId, textBy })
  return { ...t, seed, suggest, accept, versions, write, accepted }
}

test('accepting a title, a criterion or a part of the text leaves its author', async () => {
  const t = await suggesting()
  const parts: [string, Change[], string[]?][] = [
    ['title', [entitled('Remind clients', 'Remind every client')]],
    ['criterion', [CRITERION]],
    ['paragraph', [swaps(BODY[0]!, NEW[0]!)]],
    ['added', [adds(NEW[0]!, 'p2')]],
    ['one-of-all', whole(BODY, NEW), ['one-of-all-0', 'one-of-all-2']],
  ]
  for (const [name, changes, only] of parts) for (const author of [undefined, OTHER]) {
    const id = author ? `${name}-agent` : name
    await t.write(author)
    await t.suggest(id, FIRST, { changes })
    await t.accept(id, [{ suggestion: id, ...(only && { changes: only.map(one => one.replace(name, id)) }) }])
    const textBy = author && edited(author)
    assert.deepEqual((await t.readRequirement()).textBy ?? undefined, textBy, id)
    assert.deepEqual((await t.versions())[0], t.accepted(FIRST, textBy), id)
  }
})

test('accepting a text that replaces the whole earlier one names its agent, and undo brings the earlier author back', async () => {
  const t = await suggesting()
  await t.write(OTHER)
  await t.suggest('all', FIRST, { changes: whole(BODY, NEW) })
  await t.accept('all', [{ suggestion: 'all' }])
  const after = await t.readRequirement()
  assert.deepEqual([after.body.map(one => one.id), after.textBy], [['n1', 'n2'], FIRST])
  const before = { reason: 'before', by: t.person.accountId, agent: undefined, acceptedBy: undefined, textBy: OTHER }
  assert.deepEqual(await t.versions(), [t.accepted(FIRST, FIRST), before])
  assert.equal((await t.undo('all')).status, 200)
  const undone = await t.readRequirement()
  assert.deepEqual([undone.body, undone.textBy], [BODY, OTHER])
  assert.deepEqual((await t.versions())[0], { reason: 'undo', by: t.person.accountId, agent: undefined, acceptedBy: undefined, textBy: OTHER })
})

test('what a person accepts from an agent of their own is marked as its words, also in the next revision, and what Legan suggested is not', async () => {
  const t = await suggesting()
  const marksOf = ({ outside, agentWords }: { outside?: boolean; agentWords?: string }) => [outside, agentWords]
  const record = { title: 'Send reminders', body: NEW, criteria: CRITERIA }
  const records: [FactorySuggestion['kind'], FactorySuggestion['record']][] = [['requirement', record], ['blueprint', { ...record, requirements: [t.requirementId] }], ['workOrder', { ...record, blueprint: t.blueprintId }]]
  const revision = async () => (await t.all('factoryRevisions') as unknown as SpecRevision[]).filter(one => one.of === t.requirementId).toSorted((a, b) => b.n - a.n)[0]
  const steps: [string, AgentStep | undefined, string, string][] = [['legan', undefined, 'Remind clients', 'Remind all clients'], ['agent', FIRST, 'Remind all clients', 'Remind every client']]
  await t.write(undefined)
  for (const [name, from, before, after] of steps) {
    t.platform.clock.advance(60_000)
    const at = t.platform.clock.now().toISOString()
    const marks = from ? [true, at] : [undefined, undefined]
    await t.suggest(name, from, { changes: [entitled(before, after)] })
    await t.accept(name, [{ suggestion: name }])
    assert.deepEqual(marksOf(await t.readRequirement()), marks, name)
    assert.equal((await t.approve(t.person, t.blueprintId, `approve-${name}`)).status, 200)
    assert.deepEqual([(await revision())?.title, (await revision())?.outside], [after, from && true], name)
    for (const [kind, made] of records) {
      const id = `${name}-${kind}`
      await t.suggest(id, from, { kind, of: null, record: made })
      const { body } = await t.decide('accept', [{ suggestion: id }], id)
      const collection = ({ requirement: 'requirements', blueprint: 'blueprints', workOrder: 'workOrders' } as Record<string, string>)[kind] ?? ''
      const stored = await t.record(t.person, collection, body.results[0]?.record?.id ?? '')
      assert.deepEqual(marksOf(stored?.data ?? {}), marks, JSON.stringify(body.results))
    }
  }
  assert.equal((await t.undo('agent')).status, 200)
  assert.equal((await t.readRequirement()).outside, true)
})

test('undoing a decision from before versions were kept says who wrote the text it takes back', async () => {
  const t = await suggesting()
  await t.write(OTHER)
  await t.suggest('all', FIRST, { changes: whole(BODY, NEW) })
  await t.accept('all', [{ suggestion: 'all' }])
  await t.platform.db.query('delete from factory_versions where account_id = $1', [t.person.accountId])
  assert.equal((await t.undo('all')).status, 200)
  assert.deepEqual((await t.versions()).map(({ reason, textBy }) => [reason, textBy]), [['undo', OTHER], ['before', FIRST]])
})

test('a suggestion of Legan leaves the author when it changes a part, and takes the author away with the whole text', async () => {
  const t = await suggesting()
  const byLegan = (textBy?: TextAuthor) => ({ reason: 'suggestion', by: 'legan', agent: undefined, acceptedBy: t.person.accountId, textBy })
  await t.write(OTHER)
  await t.suggest('part', undefined, { session: 'chat', run: 'run', changes: [swaps(BODY[1]!, NEW[1]!)] })
  await t.accept('part', [{ suggestion: 'part' }])
  assert.deepEqual([(await t.readRequirement()).textBy, (await t.versions())[0]], [edited(OTHER), byLegan(edited(OTHER))])
  assert.equal((await t.undo('part')).status, 200)
  assert.deepEqual((await t.readRequirement()).textBy, OTHER)
  await t.accept('part-again', [{ suggestion: 'part' }])
  await t.suggest('all', undefined, { session: 'chat', run: 'run', changes: whole((await t.readRequirement()).body, [block('l1', 'Ask finance first.'), block('l2', 'Then build.')]) })
  await t.accept('all', [{ suggestion: 'all' }])
  assert.deepEqual([(await t.readRequirement()).textBy ?? undefined, (await t.versions())[0]], [undefined, byLegan()])
})

test('two connections in one decision each get a version, and the last whole text names the author', async () => {
  const t = await suggesting()
  const start = async () => {
    await t.write(undefined)
    await t.platform.db.query('delete from factory_versions where account_id = $1', [t.person.accountId])
  }
  const newest = async () => (await t.versions()).filter(one => one.reason === 'suggestion')
  const LAST = [block('m1', 'Call the client.'), block('m2', 'Write down what was said.')]

  await start()
  await t.suggest('text-1', FIRST, { changes: whole(BODY, NEW) })
  await t.suggest('text-2', SECOND, { changes: whole(NEW, LAST) })
  await t.accept('text', both('text'))
  assert.deepEqual((await t.readRequirement()).textBy, SECOND)
  assert.deepEqual(await newest(), [t.accepted(SECOND, SECOND), t.accepted(FIRST, FIRST)])
  assert.equal((await t.undo('text')).status, 200)
  const undone = await t.readRequirement()
  assert.deepEqual([undone.body, undone.textBy ?? undefined], [BODY, undefined])

  await start()
  await t.suggest('part-1', FIRST, { changes: whole(BODY, NEW) })
  await t.suggest('part-2', SECOND, { changes: [entitled('Remind clients', 'Remind every client')] })
  await t.accept('part', both('part'))
  assert.deepEqual((await t.readRequirement()).textBy, edited(FIRST))
  assert.deepEqual(await newest(), [t.accepted(SECOND, edited(FIRST)), t.accepted(FIRST, FIRST)])

  await start()
  await t.suggest('same-1', FIRST, { changes: [swaps(BODY[0]!, NEW[0]!)] })
  await t.suggest('same-2', FIRST, { changes: [swaps(BODY[1]!, NEW[1]!)] })
  await t.accept('same', both('same'))
  assert.deepEqual((await t.readRequirement()).textBy, FIRST)
  assert.deepEqual(await newest(), [t.accepted(FIRST, FIRST)])
  const kept = (await t.call<{ version: SpecVersionContent }>(t.person, 'GET', `/factory/versions/${t.requirementId}/2`)).body.version
  assert.deepEqual(kept.body.map(one => 'text' in one && one.text), NEW.map(one => 'text' in one && one.text), 'the version holds the text of both')

  await start()
  await t.suggest('pair-1', CLAUDE, { changes: whole(BODY, NEW) })
  await t.suggest('pair-2', CODEX, { changes: [entitled('Remind clients', 'Remind every client')] })
  await t.accept('pair', both('pair'))
  assert.deepEqual(await newest(), [t.accepted(CODEX, edited(CLAUDE)), t.accepted(CLAUDE, CLAUDE)], 'two agents of one person stay apart')
})

test('a suggestion through the tool that keeps the words of a person leaves the person as the author', async () => {
  const t = await setupAgent()
  const spec = await t.start()
  const long = 'Send each client one email three days before the invoice is due, and stop when the money arrives. Finance writes each email by hand today. That takes two hours each week.'
  const parts = long.split(/(?<=\.) /)
  const list = parts.map(one => `- ${one}`).join('\n')
  const cases: [string, Block[], string, boolean][] = [
    ['paragraphs made a list', parts.map((one, i) => block(`a${i}`, one)), list, true],
    ['a paragraph cut into a list', [block('b', long)], list, true],
    ['a paragraph made a quote', [block('c', long)], `> ${long}`, true],
    ['one Chinese character', [block('d', '请在发票到期前三天给每位客户发送一封电子邮件')], '请在发票到期前两天给每位客户发送一封电子邮件', true],
    ['a short text made longer', [block('e', 'Send an email.')], 'Send an email to every client three days before the invoice is due, once.', true],
    ['a new text', [block('f', long)], 'Call the customer.\n\nWrite down the answer.', false],
  ]
  for (const [name, body, text, stays] of cases) {
    const [seeded] = await t.records.mutate<string>(t.person.accountId, 'server:factory', [{ mutationId: `factory:seed-${body[0]!.id}`, collection: 'requirements', id: t.requirementId, op: 'patch', data: { body, textBy: OTHER } }])
    assert.equal(seeded?.status, 'applied', name)
    await t.suggest(spec, { text })
    const open = (await t.suggestions()).find(one => one.state === 'open')
    assert.ok(open, name)
    await t.decide('accept', [{ suggestion: open.id }])
    assert.deepEqual((await t.readRequirement()).textBy ?? null, stays ? edited(OTHER) : null, name)
  }
})

test('undo is refused only while the same connection has a newer suggestion open', async () => {
  const t = await suggesting()
  await t.write(undefined)
  await t.suggest('done', FIRST, { changes: [entitled('Remind clients', 'Remind every client')] })
  await t.suggest('of-second', SECOND, { changes: [CRITERION] })
  await t.suggest('other-person', { ...FIRST, by: 'another-person' }, { changes: [CRITERION] })
  await t.suggest('other-agent', { ...FIRST, agent: CODEX.agent }, { changes: [CRITERION] })
  await t.accept('done', [{ suggestion: 'done' }])
  await t.suggest('newer', FIRST, { changes: [CRITERION] })
  const refused = await t.undo('done')
  assert.deepEqual([refused.status, (await t.readRequirement()).title], [409, 'Remind every client'])
  await t.seed('factorySuggestions', 'newer', 'patch', { state: 'withdrawn' })
  assert.equal((await t.undo('done')).status, 200)
  assert.equal((await t.readRequirement()).title, 'Remind clients')
})

test('a record made from a suggestion keeps the agent that wrote it', async () => {
  const t = await suggesting()
  const record = { title: 'Written by a connection', body: NEW, criteria: [] }
  for (const [kind, collection, more] of [['requirement', 'requirements', {}], ['blueprint', 'blueprints', { requirements: [t.requirementId] }]] satisfies [FactorySuggestion['kind'], string, object][]) {
    await t.suggest(`new-${kind}`, FIRST, { kind, of: null, record: { ...record, ...more } })
    await t.accept(`new-${kind}`, [{ suggestion: `new-${kind}` }])
    const made = (await t.all(collection) as unknown as (Requirement | Blueprint)[]).find(one => one.title === record.title)
    assert.deepEqual(made?.textBy, FIRST, kind)
  }
})
