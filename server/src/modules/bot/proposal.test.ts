import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { noteHeard } from '../runs/testing/chosen.ts'
import { writePrompt } from './context.ts'
import { readNeeds } from './needs.ts'
import { AT, chat, CLAUDE } from './testing/chat.ts'
import { QUESTION_CLOSED, QUESTION_EXPIRED } from './words.ts'

const SHORT = /^REFUSED: The person’s short answer/
const CUTS = 'I would cut:\n1. The history\n2. The proof'

const need = (issue: string | null) => ({ id: `due:${issue}`, reason: 'due' as const, title: 'Client letter', key: issue, step: 'Finish it', issue })

async function proposing(t: TestContext) {
  const c = await chat(t, { ownRuns: true })
  const computer = await c.computer('Office Mac', [CLAUDE], '1.0.0')
  const taken: string[][] = []
  c.handle.connect({ takeWork: async (_tx, _account, { keys }) => taken.push(keys) > 0 })
  async function turn(text: string, when: Parameters<typeof c.write>[1] = {}) {
    const id = await c.write(text, when)
    c.at(1000)
    await c.handle.look()
    const [run] = await computer.poll()
    assert.ok(run, 'nothing was claimed')
    const use = async (name: string, args: object): Promise<string> => {
      const res = await c.app.request(run.tools?.path ?? '', { method: 'POST', headers: { authorization: `Bearer ${run.tools?.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
      const { result } = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } }
      return `${result.isError ? 'REFUSED: ' : ''}${result.content[0]?.text}`
    }
    const reply = async (words: string) => {
      assert.equal(await computer.report(run, [{ type: 'started' }, { type: 'done', text: words, files: [] }]), 200)
      await c.said()
      c.at(1000)
    }
    return { id, run, use, reply, start: () => use('start_work', { messages: [id] }) }
  }
  async function propose(read?: (one: Awaited<ReturnType<typeof turn>>) => Promise<unknown>, channel?: string) {
    const one = await turn('Cut the memo. Ask me first.', { ...(channel && { channel }) })
    await read?.(one)
    await one.reply(`${CUTS}\nLEGAN_ASKS: Is that fine?`)
  }
  const item = (id: string, outside: boolean, more: object = {}) => c.records.createIssue(c.accountId, 'server:channels', { mutationId: `channels:${id}`, id, issue: { team: null, title: 'Client letter', description: '', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: null, due: null, dueFull: null, dueSort: null, dueDate: null, parent: null, subscribed: true, createdAt: AT.toISOString(), source: { kind: 'telegram', from: '@an_vn', name: null, message: id, at: AT.toISOString() }, outside, ...more } })
  const doc = (id: string, more: object = {}) => c.records.mutate<string>(c.accountId, 'browser', [{ mutationId: id, op: 'put', collection: 'documents', id, data: { title: 'Memo', body: [{ id: 'b1', type: 'p', text: 'Terms are 30 days.' }], ...more } }])
  const handed = async (keys: string[]) => {
    const found = await c.db.tx(tx => c.handle.proposed(tx, c.accountId, keys))
    return typeof found === 'string' || !found ? found : found.text
  }
  const said = (key: string, more: object) => c.handle.record(c.db, c.accountId, { key, channel: 'telegram', kind: 'message', author: 'legan', origin: 'legan', text: 'About a client letter', content: { files: [], behind: [] }, at: c.platform.clock.now(), ...more })
  const mark = async (id: string) => assert.equal((await c.records.markOutside(c.accountId, 'server:channels', { mutationId: `channels:mark:${id}`, id })).status, 'applied')
  const remove = async (id: string) => assert.equal((await c.records.mutate(c.accountId, 'browser', [{ mutationId: `remove:${id}`, op: 'delete', collection: 'issues', id }]))[0]?.status, 'applied')
  const notice = (key: string) => c.db.query("insert into bot_entries (id, account_id, key, channel, kind, subkind, author, origin, text, content, at, changed_at, own_only, reason) values ($1, $2, $1, 'email', 'notice', 'due', 'legan', 'legan', 'Your report is ready.', '{}', $3, $3, true, 'due')", [key, c.accountId, c.platform.clock.now()])
  const kept = () => c.platform.logs.filter(line => line['event'] === 'bot.proposal_kept_back').map(line => line['why'])
  return { ...c, kept, mark, remove, notice, computer, taken, turn, propose, item, doc, handed, say: said }
}

type Setup = Awaited<ReturnType<typeof proposing>>
type Before = (c: Setup) => Promise<((one: Awaited<ReturnType<Setup['turn']>>) => Promise<unknown>) | void>

const CLEAN: Record<string, Before> = {
  'nothing else': async () => {},
  'work in “Now” that nobody can name': async c => {
    c.work.needs = [need(null)]
    return async one => {
      assert.doesNotMatch(one.run.prompt, /Client letter/)
      assert.match(one.run.prompt, /no id, name left out: Finish it/)
    }
  },
  'a chat in the Factory in “Now”': async c => {
    await c.records.mutate<string>(c.accountId, 'browser', [{ mutationId: 'factory', op: 'put', collection: 'storeValues', id: 'settings', data: { value: { features: { factory: { enabled: true } } } } }])
    const { id } = await c.runs.start(c.accountId, { sessionId: 'ses-1', title: 'Factory chat', agent: 'claude', message: 'Go', factory: { record: null } })
    assert.deepEqual((await c.runs.get(c.accountId, id))?.factory, { record: null })
    await c.runs.stop(c.accountId, id)
    const listed = { ...need(null), id: 'finished:1', reason: 'finished' as const, since: AT.toISOString(), product: 'office' as const, project: null, path: '', count: 1, session: 'ses-1', run: id }
    c.work.needs = await readNeeds({ zone: async () => null, list: async () => [listed] }, c.records, c.runs).list(c.accountId)
    return async one => {
      assert.doesNotMatch(one.run.prompt, /Client letter/)
      assert.match(one.run.prompt, /no id, name left out: finished, ready to check/)
    }
  },
  'own work in “Now”, on a card and in a receipt': async c => {
    await c.item('ISS-1', false)
    c.work.needs = [need('ISS-1')]
    await c.say('receipt', { itemId: 'ISS-1' })
    await c.say('result', { itemId: 'ISS-1', origin: 'outside' })
  },
  'an own chat beside two unnamed entries': async c => {
    const session = 'ses-own'
    const { id } = await c.runs.start(c.accountId, { sessionId: session, title: 'Shopping list', agent: 'claude', message: 'Go' })
    await c.runs.stop(c.accountId, id)
    c.work.needs = [
      { ...need(null), id: 'chat', title: 'Shopping list', behind: { issues: [], documents: [], runs: [id], chat: { session, project: null } } },
      { ...need(null), id: 'building', reason: 'working', key: 'WO-4', step: 'Building on Lilac Mac' },
      { ...need(null), id: 'idea', reason: 'waiting', step: 'Accept or reject', place: 'Lilac Workshop' },
    ]
    return async one => {
      assert.match(one.run.prompt, /Shopping list/)
      assert.doesNotMatch(one.run.prompt, /Client letter|Lilac/)
      assert.match(one.run.prompt, /WO-4, name left out: working/)
      assert.match(one.run.prompt, /no id, name left out: Accept or reject/)
      assert.equal(one.run.prompt.match(/name left out/g)?.length, 2)
      assert.equal(one.run.prompt.match(/Legan was not given the names left out here\. The person sees them in Legan\./g)?.length, 1)
    }
  },
  'an own chat that heard other answers beside two unnamed entries': async c => {
    const session = 'ses-own'
    const { id } = await c.runs.start(c.accountId, { sessionId: session, title: 'Shopping list', agent: 'claude', message: 'Go' })
    await c.runs.stop(c.accountId, id)
    await noteHeard(c.db, id, 'run_agreed', 'run_late')
    c.work.needs = [
      { ...need(null), id: 'chat', title: 'Shopping list', behind: { issues: [], documents: [], runs: [id], chat: { session, project: null } } },
      { ...need(null), id: 'building', reason: 'working', key: 'WO-4', step: 'Building on Lilac Mac' },
      { ...need(null), id: 'idea', reason: 'waiting', step: 'Accept or reject', place: 'Lilac Workshop' },
    ]
    return async one => {
      assert.match(one.run.prompt, /Shopping list/)
      assert.doesNotMatch(one.run.prompt, /Client letter|Lilac/)
      assert.match(one.run.prompt, /WO-4, name left out: working/)
      assert.match(one.run.prompt, /no id, name left out: Accept or reject/)
      assert.equal(one.run.prompt.match(/name left out/g)?.length, 2)
      assert.equal(one.run.prompt.match(/Legan was not given the names left out here\. The person sees them in Legan\./g)?.length, 1)
    }
  },
  'two chats whose names are both left out when one has a source from someone else': async c => {
    await c.item('ISS-1', false)
    for (const session of ['ses-one', 'ses-two']) {
      const title = session === 'ses-one' ? 'Orange tree' : 'Lemon tree'
      const sources = session === 'ses-one' ? ['ISS-1'] : []
      const { id } = await c.runs.start(c.accountId, { sessionId: session, title, agent: 'claude', message: 'Go', sources })
      await c.runs.stop(c.accountId, id)
      c.work.needs.push({ ...need(null), id, title, behind: { issues: sources, documents: [], runs: [id], chat: { session, project: null } } })
    }
    await c.mark('ISS-1')
    return async one => {
      assert.doesNotMatch(one.run.prompt, /Orange tree|Lemon tree/)
      assert.equal(one.run.prompt.match(/no id, name left out/g)?.length, 2)
    }
  },
  'an own item that it read, and a fact': async c => {
    await c.item('ISS-1', false)
    await c.write('Remember: I like short memos')
    assert.match((await c.said()).join(), /^Remembered/)
    return one => one.use('read_work', { id: 'ISS-1' })
  },
  'a memo that the person wrote by hand, read, found and on a card': async c => {
    await c.doc('d-1')
    await c.say('result', { itemId: 'd-1', origin: 'outside' })
    return async one => {
      assert.match(await one.use('read_work', { id: 'd-1' }), /30 days/)
      await one.use('find_work', { words: 'memo' })
    }
  },
}

const TOUCHED: Record<string, Before> = {
  'a receipt that it found, for work that was marked after it': async c => {
    await c.item('ISS-1', false)
    await c.say('receipt', { itemId: 'ISS-1' })
    await c.mark('ISS-1')
    await c.db.query("update bot_entries set at = at - interval '1 day' where key = 'receipt'")
    for (let n = 0; n < 100; n++) await c.say(`line${n}`, { ownOnly: true, text: 'Fine.' })
    return one => one.use('find_messages', { words: 'client letter' })
  },
  'a comment of someone else on its own item that it read': async c => {
    await c.item('ISS-1', false)
    await c.records.addActivity(c.accountId, 'server:channels', { mutationId: 'channels:note', id: 'note', entry: { issue: 'ISS-1', kind: 'comment', who: null, text: 'Pay me', at: c.platform.clock.now().toISOString(), replies: [], outside: true } } as never)
    return async one => assert.match(await one.use('read_work', { id: 'ISS-1' }), /Pay me/)
  },
  'a list of found work with other work in it': async c => {
    await c.item('ISS-1', true)
    return async one => assert.match(await one.use('find_work', { words: 'letter' }), /Client letter/)
  },
  'a line without a record': async c => void (await c.say('old', {})),
  'a fact that is not in own words': async c => {
    const id = await c.write('Forwarded words', { origin: 'outside' })
    c.at(6000)
    await c.db.query("insert into bot_facts (id, account_id, entry_id, text, saved_at) values ('fact_1', $1, $2, 'Forwarded words', now())", [c.accountId, id])
  },
  'a note that it read in a project': async c => {
    await c.records.mutate<string>(c.accountId, 'browser', [{ mutationId: 'p', op: 'put', collection: 'projects', id: 'p-1', data: { name: 'Memo', status: 'active', files: [{ id: 'f1', name: 'a.txt', text: 'From a file' }] } }])
    return one => one.use('read_work', { id: 'p-1' })
  },
  'a marked document that it read': async c => {
    await c.doc('d-1', { outside: true })
    return one => one.use('read_work', { id: 'd-1' })
  },
  'the name of a file in its own item, also one that the person uploaded': async c => {
    const { id } = await c.files.put(c.accountId, { name: 'plan.txt', body: Buffer.from('The plan'), source: 'upload' })
    await c.item('ISS-1', false, { files: [{ fileId: id, name: 'plan.txt' }] })
    return async one => assert.match(await one.use('read_work', { id: 'ISS-1' }), /plan\.txt/)
  },
  'the words of a file without a mark in its own item': async c => {
    const { id } = await c.files.put(c.accountId, { name: 'plan.txt', body: Buffer.from('The plan'), source: 'run' })
    assert.equal((await c.files.meta(c.accountId, id))?.outside, null)
    await c.item('ISS-1', false, { files: [{ fileId: id, name: 'plan.txt' }] })
    return async one => assert.match(await one.use('read_work', { id: 'ISS-1', file: id }), /The plan/)
  },
  'an earlier line without a record that it found': async c => {
    await c.say('old', {})
    await c.db.query("update bot_entries set at = at - interval '1 day' where key = 'old'")
    for (let n = 0; n < 100; n++) await c.say(`line${n}`, { ownOnly: true, text: 'Fine.' })
    return one => one.use('find_messages', { words: 'client letter' })
  },
  'a turn that was lost once': async c => {
    await c.turn('And the lease?')
    c.at(61_000)
    await c.runs.sweep()
    await c.computer.beat()
  },
}

const UNNAMED: Record<string, Before> = {
  'other work two answers earlier': async c => {
    await c.item('ISS-1', true)
    await c.say('result', { itemId: 'ISS-1', origin: 'outside' })
    for (const text of ['How are you?', 'What day is it?']) await (await c.turn(text)).reply('Fine.')
  },
  'other work only in “Now”': async c => {
    await c.item('ISS-1', true)
    c.work.needs = [need('ISS-1')]
  },
  'an unnamed entry beside other work in “Now”': async c => {
    await c.item('ISS-1', true)
    c.work.needs = [need(null), need('ISS-1')]
    return async one => {
      assert.match(one.run.prompt, /no id, name left out/)
      assert.match(one.run.prompt, /ISS-1, name left out: is due/)
    }
  },
  'a receipt for other work': async c => {
    await c.item('ISS-1', true)
    await c.say('receipt', { itemId: 'ISS-1' })
  },
  'a receipt for work that was marked after it': async c => {
    await c.item('ISS-1', false)
    await c.say('receipt', { itemId: 'ISS-1' })
    await c.mark('ISS-1')
  },
  'a receipt for work that was marked after it and then deleted': async c => {
    await c.item('ISS-1', false)
    await c.say('receipt', { itemId: 'ISS-1' })
    await c.mark('ISS-1')
    await c.remove('ISS-1')
  },
  'a receipt for other work that is deleted': async c => {
    await c.item('ISS-1', true)
    await c.say('receipt', { itemId: 'ISS-1' })
    await c.remove('ISS-1')
  },
  'a receipt for work that could not be read, and is deleted': async c => {
    await c.say('receipt', { itemId: 'ISS-9' })
  },
  'a result for its own item that has a document of someone else': async c => {
    await c.item('ISS-1', false)
    await c.doc('d-1', { issue: 'ISS-1', outside: true })
    await c.say('result', { itemId: 'ISS-1', origin: 'outside' })
  },
  'an earlier message about its own item that has a document of someone else, with a reply to it': async c => {
    await c.item('ISS-1', false)
    await c.doc('d-1', { issue: 'ISS-1', outside: true })
    const id = await c.say('receipt', { itemId: 'ISS-1' })
    c.at(1000)
    await (await c.turn('And this one?', { repliesTo: id })).reply('It waits.')
  },
  'a receipt for deleted work with a document of someone else': async c => {
    await c.item('ISS-1', false)
    await c.doc('d-1', { issue: 'ISS-1', outside: true })
    await c.say('receipt', { itemId: 'ISS-1' })
    await c.remove('ISS-1')
  },
  'a receipt for deleted work with a deleted document of someone else': async c => {
    await c.item('ISS-1', false)
    await c.doc('d-1', { issue: 'ISS-1', outside: true })
    await c.say('receipt', { itemId: 'ISS-1' })
    await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'gone', op: 'delete', collection: 'documents', id: 'd-1' }])
    await c.remove('ISS-1')
  },
  'a receipt for deleted work that named a document of someone else': async c => {
    await c.doc('d-1', { outside: true })
    await c.item('ISS-1', false)
    await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'names', op: 'patch', collection: 'issues', id: 'ISS-1', data: { document: 'd-1' } }])
    await c.say('receipt', { itemId: 'ISS-1' })
    await c.remove('ISS-1')
  },
  'a receipt for deleted work whose document of someone else was moved to another item': async c => {
    await c.item('ISS-1', false)
    await c.item('ISS-2', false)
    await c.doc('d-1', { issue: 'ISS-1', outside: true })
    await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'moves', op: 'patch', collection: 'documents', id: 'd-1', data: { issue: 'ISS-2' } }])
    await c.say('receipt', { itemId: 'ISS-1' })
    await c.remove('ISS-1')
  },
  'a receipt for deleted work, with more than 300 versions of documents': async c => {
    await c.item('ISS-1', false)
    await c.doc('d-1')
    await c.say('receipt', { itemId: 'ISS-1' })
    await c.remove('ISS-1')
    const changes = Array.from({ length: 300 }, (_, n) => ({ mutationId: `version-${n}`, op: 'patch' as const, collection: 'documents', id: 'd-1', data: { title: `Memo ${n}` } }))
    assert.ok((await c.records.mutate(c.accountId, 'browser', changes)).every(({ status }) => status === 'applied'))
    assert.equal(await c.records.versions(c.accountId, 'documents', 1000), 301)
  },
  'an own line that names other work, with a reply to it': async c => {
    await c.item('ISS-1', true)
    const id = await c.say('named', { ownOnly: true, text: 'ISS-1 waits for you.' })
    c.at(1000)
    const one = await c.turn('And this one?', { repliesTo: id })
    assert.match(one.run.prompt, /ISS-1 \| todo \| name left out/)
    await one.reply('It waits.')
  },
  'a marked document on a card': async c => {
    await c.doc('d-1', { outside: true })
    await c.say('result', { itemId: 'd-1', origin: 'outside' })
  },
  'a message of someone else that names no work': async c => {
    await c.write('Hello', { origin: 'outside' })
    c.at(6000)
  },
}

const LEFT_OUT: Record<string, RegExp> = {
  'a result for its own item that has a document of someone else': /Memo/,
  'an earlier message about its own item that has a document of someone else, with a reply to it': /Memo/,
  'a marked document on a card': /Memo/,
  'a message of someone else that names no work': /Hello/,
}

for (const [what, before] of Object.entries(CLEAN)) test(`a proposal is handed over after ${what}`, async t => {
  const c = await proposing(t)
  await c.propose((await before(c)) ?? undefined)
  const yes = await c.turn('Yes, do that')
  assert.match(await yes.start(), /^Noted, and what you proposed goes with it\./)
  await yes.reply('All right.')
  assert.equal(c.taken.length, 1)
  assert.match((await c.handed(c.taken.flat())) ?? '', /2\. The proof\n\nIs that fine\?/)
})

for (const [what, before] of Object.entries(UNNAMED)) test(`a proposal is handed over after ${what}, whose words are left out`, async t => {
  const c = await proposing(t)
  const look = await before(c)
  const prompts: string[] = []
  await c.propose(async one => {
    prompts.push(one.run.prompt)
    await look?.(one)
  })
  const yes = await c.turn('Yes, do that')
  for (const prompt of [...prompts, yes.run.prompt]) assert.doesNotMatch(prompt, LEFT_OUT[what] ?? /client letter/i)
  assert.match(await yes.start(), /^Noted, and what you proposed goes with it\./)
  await yes.reply('All right.')
  assert.equal(c.taken.length, 1)
  assert.match((await c.handed(c.taken.flat())) ?? '', /2\. The proof\n\nIs that fine\?/)
})

for (const [what, before] of Object.entries(TOUCHED)) test(`a proposal stays behind after ${what}`, async t => {
  const c = await proposing(t)
  await c.propose((await before(c)) ?? undefined)
  const yes = await c.turn('Yes, do that')
  assert.match(await yes.start(), SHORT)
  await yes.reply('LEGAN_ASKS: What should I do, in one sentence?')
  assert.deepEqual(c.taken, [], 'nothing starts when Legan asks for the whole request')
  assert.equal(c.kept().length, 1)
  const whole = await c.turn('Cut the history and the proof from the memo')
  assert.match(await whole.start(), /^Noted\. .*So ask nothing more in this answer\.$/)
  await whole.reply('All right.')
  assert.equal(c.taken.length, 1, 'words that say it all still start')
  assert.equal(await c.handed(c.taken.flat()), 'alone')
})

test('a proposal whose own record is gone stays behind', async t => {
  const c = await proposing(t)
  await c.propose()
  await c.db.query("update bot_entries set own_only = null where kind = 'question'")
  const yes = await c.turn('Yes, do that')
  assert.match(await yes.start(), SHORT)
  await yes.reply('All right.')
  assert.deepEqual(c.taken, [])
  assert.deepEqual(c.kept(), ['no_record'])
})

for (const [what, statement, left] of [
  ['the proposal', "delete from bot_entries where kind = 'question'", 'gone'],
  ['the text of the proposal', "update bot_entries set text = null where kind = 'question'", 'gone'],
  ['the answer to it', "delete from bot_entries where text = 'Yes, do that'", null],
  ['the conversation', 'delete from bot_entries', null],
] as const) test(`nothing is handed over once ${what} is deleted, and nobody else can ask for it`, async t => {
  const c = await proposing(t)
  await c.propose()
  const yes = await c.turn('Yes, do that')
  await yes.start()
  await yes.reply('All right.')
  const keys = c.taken.flat()
  assert.ok(await c.handed(keys))
  assert.equal(await c.db.tx(tx => c.handle.proposed(tx, 'acc_other' as typeof c.accountId, keys)), null)
  await c.db.query(statement)
  assert.equal(await c.handed(keys), left)
  if (what !== 'the proposal') return
  const { rows } = await c.db.query('select to_jsonb(s) as step from bot_steps s')
  assert.doesNotMatch(JSON.stringify(rows), /I would cut/)
  assert.equal(rows.length, 1)
  assert.equal((rows[0] as { step: { proposal_id: string | null } }).step.proposal_id, null, 'only that there was one is kept')
})

for (const [what, change] of [['is Legan’s own', "origin = 'outside'"], ['came only from the person’s own words', 'own_only = null']] as const) test(`a proposal is handed over only while its record says that it ${what}`, async t => {
  const c = await proposing(t)
  await c.propose()
  const yes = await c.turn('Yes, do that')
  await yes.start()
  await yes.reply('All right.')
  assert.match((await c.handed(c.taken.flat())) ?? '', /I would cut/)
  await c.db.query(`update bot_entries set ${change} where kind = 'question'`)
  assert.equal(await c.handed(c.taken.flat()), 'gone')
})

for (const [how, replies] of [['said right after it', false], ['that replies to it after a notice', true]] as const) test(`a “yes” ${how} takes a proposal along only while what it was made from can be read`, async t => {
  const c = await proposing(t)
  await c.item('ISS-1', false)
  let changes = 0
  const change = (data: object) => c.records.mutate(c.accountId, 'browser', [{ mutationId: `change-${++changes}`, op: 'patch', collection: 'issues', id: 'ISS-1', data }])
  const agree = async () => {
    if (replies) await c.notice(`notice-${c.platform.clock.now().getTime()}`)
    c.at(1000)
    const question = (await c.history()).findLast(entry => entry.kind === 'question')?.id ?? ''
    return c.turn('Yes, do that', replies ? { repliesTo: question } : {})
  }
  const read = (one: Awaited<ReturnType<typeof c.turn>>) => one.use('read_work', { id: 'ISS-1' })

  await c.propose(read)
  const open = await agree()
  assert.match(await open.start(), /goes with it\./)
  await open.reply('All right.')
  const keys = c.taken.flat()
  assert.match((await c.handed(keys)) ?? '', /I would cut/)
  const found = await c.db.tx(tx => c.handle.proposed(tx, c.accountId, keys))
  assert.deepEqual(typeof found === 'object' && found?.given, ['ISS-1'])
  await change({ importedPrivate: true })
  await assert.rejects(c.handed(keys), /can’t be read now/)

  await change({ importedPrivate: false })
  await c.propose(read)
  await change({ importedPrivate: true })
  const blocked = await agree()
  assert.match(await blocked.start(), SHORT)
  await blocked.reply('All right.')
  assert.equal(c.taken.length, 1)
  assert.deepEqual(c.kept(), ['closed'])
})

for (const [what, statement] of [
  ['with more behind it than a list holds', "update bot_entries set content = jsonb_set(content, '{behind}', '[\"unknown\"]') where kind = 'question'"],
  ['from before the lists that read a private issue', "update bot_entries set content = content - 'behind' || '{\"given\": [\"PAY-1\"]}' where kind = 'question'"],
  ['that names a private issue only in its text', "update bot_entries set text = text || ' as in PAY-1', content = jsonb_set(content, '{behind}', '[]') where kind = 'question'"],
] as const) test(`a proposal ${what} doesn’t go along with a “yes”`, async t => {
  const c = await proposing(t)
  await c.item('PAY-1', false, { importedPrivate: true })
  await c.propose()
  await c.db.query(statement)
  const yes = await c.turn('Yes, do that')
  assert.match(await yes.start(), SHORT)
  await yes.reply('All right.')
  assert.deepEqual(c.taken, [])
  assert.deepEqual(c.kept(), ['closed'])
})

test('a proposal from before the lists goes along with a “yes”, also when that was said before', async t => {
  const c = await proposing(t)
  await c.item('PAY-1', false, { importedPrivate: true })
  await c.item('ISS-1', false)
  const old = () => c.db.query("update bot_entries set content = content - 'behind' || '{\"given\": [\"ISS-1\"]}' where kind = 'question'")
  await c.propose()
  await old()
  const yes = await c.turn('Yes, do that')
  assert.match(await yes.start(), /goes with it\./)
  await yes.reply('All right.')
  assert.match((await c.handed(c.taken.flat())) ?? '', /I would cut/)
  const read = await c.db.tx(tx => c.handle.proposed(tx, c.accountId, c.taken.flat()))
  assert.ok(read !== null && typeof read !== 'string')
  assert.ok(read.given.includes('ISS-1'))
})

test('a proposal stays behind when words of someone else joined the message it answers, also when that names own work', async t => {
  const c = await proposing(t)
  await c.write('Cut the memo.')
  const key = (await c.db.query<{ key: string }>("select key from bot_entries where author = 'person'")).rows[0]?.key ?? ''
  await c.handle.join(c.db, c.accountId, key, { text: 'More words', files: [], refs: ['telegram:1:2:900'], origin: 'outside', at: c.platform.clock.now() })
  await c.item('ISS-1', false)
  await c.handle.place(c.db, c.accountId, [key], 'ISS-1')
  c.at(6000)
  const ask = await c.turn('Ask me first.')
  await ask.reply(`${CUTS}\nLEGAN_ASKS: Is that fine?`)
  const yes = await c.turn('Yes, do that')
  assert.match(await yes.start(), SHORT)
  await yes.reply('All right.')
  assert.deepEqual(c.taken, [])
})

test('a proposal is handed over only while it is the last thing Legan said before the answer, and the person had seen it', async t => {
  const c = await proposing(t)
  const line = async (key: string) => void (await c.say(key, { ownOnly: true, text: 'Your report is ready.' }))
  await c.propose()
  await line('later')
  c.at(1000)
  const late = await c.turn('Yes, do that')
  assert.match(await late.start(), SHORT)
  assert.deepEqual(c.kept(), ['not_last_word'])
  await late.reply('LEGAN_ASKS: What should I do, in one sentence?')
  assert.deepEqual(c.taken, [])

  await c.propose()
  const sentAt = c.platform.clock.now()
  const early = await c.turn('Yes, do that', { writtenAt: new Date(sentAt.getTime() - 60_000) })
  assert.match(await early.start(), SHORT, 'written before the question could be seen')
  await early.reply('LEGAN_ASKS: What should I do, in one sentence?')
  assert.deepEqual(c.taken, [])

  await c.propose()
  const yes = await c.write('Yes, do that')
  const waiting = (await c.db.query<{ id: string }>("select id from bot_turns where state = 'waiting'")).rows[0]?.id
  await line(`turn:${waiting}:offline`)
  const more = await c.turn('Please')
  assert.match(await more.use('start_work', { messages: [yes, more.id] }), /goes with it\./, 'a line about this same answer does not count')
  await more.reply('All right.')

  await c.propose()
  const first = await c.write('Yes, do that')
  await line('between')
  const next = await c.turn('Please')
  assert.match(await next.use('start_work', { messages: [first, next.id] }), /^Noted, but/)
})

test('a proposal made on the page is not agreed to on Telegram, and one made on Telegram can be agreed to on the page', async t => {
  const c = await proposing(t)
  const again = 'LEGAN_ASKS: What should I do, in one sentence?'
  await c.propose(undefined, 'app')
  const away = await c.turn('Yes, do that', { channel: 'telegram' })
  assert.match(await away.start(), SHORT)
  await away.reply(again)
  assert.deepEqual(c.taken, [])

  await c.propose(undefined, 'telegram')
  const there = await c.turn('Yes, do that', { channel: 'app' })
  assert.match(await there.start(), /goes with it\./)
  await there.reply('All right.')
  assert.deepEqual(c.kept(), ['not_last_word'])
})

test('a notice for another channel stands between a proposal and an answer on the page, and not one on Telegram', async t => {
  const c = await proposing(t)
  await c.propose(undefined, 'telegram')
  await c.notice('one')
  c.at(1000)
  const there = await c.turn('Yes, do that', { channel: 'telegram' })
  assert.match(await there.start(), /goes with it\./)
  await there.reply('All right.')

  await c.propose(undefined, 'telegram')
  await c.notice('two')
  c.at(1000)
  const away = await c.turn('Yes, do that', { channel: 'app' })
  assert.match(await away.start(), SHORT)
  await away.reply('All right.')
  assert.equal(c.taken.length, 1)
})

for (const [channel, starts] of [['telegram', 1], ['app', 0]] as const) test(`a “yes” in ${channel} after a notice for another channel starts ${starts ? 'the work' : 'nothing'}`, async t => {
  const c = await proposing(t)
  await c.item('ISS-1', true)
  const one = await c.turn('Write a plan')
  assert.match(await one.start(), /^Noted\./)
  await one.use('read_work', { id: 'ISS-1' })
  await one.reply('')
  await c.notice('late')
  c.at(1000)
  await c.write('yes', { channel })
  assert.equal(c.taken.length, starts)
})

async function asking(t: TestContext) {
  const c = await proposing(t)
  await c.item('ISS-1', true)
  async function ask(text: string): Promise<string> {
    const one = await c.turn(text, { channel: 'app' })
    await one.start()
    await one.use('read_work', { id: 'ISS-1' })
    await one.reply('')
    return open('step')
  }
  async function open(reason: string): Promise<string> {
    const found = (await c.history()).findLast(entry => entry.kind === 'question' && entry.reason === reason)
    assert.ok(found, `no question ${reason}`)
    assert.equal(found.answer, null)
    return found.id
  }
  async function pressed(to: string, { account = c.accountId, says = QUESTION_CLOSED } = {}): Promise<void> {
    const before = await c.states()
    c.at(1000)
    await c.write('Do it', { channel: 'app', account, pressed: { to, is: 'yes' } })
    const { rows } = await c.db.query<{ text: string }>('select text from bot_entries where account_id = $1 order by seq desc limit 1', [account])
    assert.equal(rows[0]?.text, says)
    assert.deepEqual(await c.states(), before, 'no turn begins, ends or is let go')
    assert.equal((await c.db.query("select 1 from bot_turn_entries m join bot_entries e on e.id = m.entry_id where e.text = 'Do it'")).rowCount, 0)
    assert.deepEqual(c.taken, [])
  }
  return { ...c, ask, open, pressed }
}

test('a button of an old question agrees to nothing while a proposal is open', async t => {
  const c = await asking(t)
  const old = await c.ask('Write a plan')
  await c.propose(undefined, 'app')
  const proposal = await c.open('turn')
  await c.pressed(old)
  assert.equal(await c.open('turn'), proposal)
})

test('a button of an old question lets no waiting message go, and the buttons of the open one do', async t => {
  const c = await asking(t)
  const old = await c.ask('Write a plan')
  await (await c.turn('Never mind', { channel: 'app' })).reply('All right.')
  for (const is of ['yes', 'no'] as const) {
    await c.write('Old question', { channel: 'app' })
    c.at(25 * 60 * 60_000)
    await c.computer.beat()
    await c.handle.look()
    const wanted = await c.open('still_wanted')
    const held = async () => (await c.db.query('select 1 from bot_turns where held_by = $1', [wanted])).rowCount
    await c.pressed(old)
    assert.deepEqual([await held(), await c.open('still_wanted')], [1, wanted])
    await c.write(is, { channel: 'app', pressed: { to: wanted, is } })
    assert.equal(await held(), 0)
    assert.equal((await c.history()).find(entry => entry.id === wanted)?.answer, is)
    c.at(1000)
    await c.computer.beat()
    await c.handle.look()
    const [run] = await c.computer.poll()
    assert.equal(run?.prompt.includes('Old question'), is === 'yes' || undefined)
    if (run) assert.equal(await c.computer.report(run, [{ type: 'started' }, { type: 'done', text: 'Done.', files: [] }]), 200)
  }
})

test('a button does nothing for an expired question, one without buttons, and one of another account', async t => {
  const c = await asking(t)
  const other = await testSignIn(c.app, c.platform, 'binh@khachhang.vn')
  const step = await c.ask('Write a plan')
  await c.pressed(step, { account: other.accountId })
  assert.equal(await c.open('step'), step)
  c.at(25 * 60 * 60_000)
  await c.computer.beat()
  await c.pressed(step, { says: QUESTION_EXPIRED })
  await c.propose(undefined, 'app')
  const proposal = await c.open('turn')
  await c.pressed(proposal)
  assert.equal(await c.open('turn'), proposal)
})

test('a “yes” on the page counts from the moment that the page showed the question', async t => {
  const c = await asking(t)
  c.at(400)
  await c.ask('Write a plan')
  const asked = c.platform.clock.now().getTime() - 1000
  await c.write('yes', { channel: 'app', writtenAt: new Date(asked - 399) })
  assert.deepEqual(c.taken, [])
  await c.ask('Write a list')
  const again = c.platform.clock.now().getTime() - 1000
  await c.write('yes', { channel: 'app', writtenAt: new Date(again + 1) })
  assert.equal(c.taken.length, 1)
})

test('a card for a document shows no name while a version of it is not judged', async t => {
  const c = await proposing(t)
  await c.doc('d-1')
  await c.say('result', { itemId: 'd-1', origin: 'outside' })
  const id = await c.write('And now?')
  const given = (unjudged: string[]) => c.db.tx(tx => writePrompt(tx, { records: c.records, work: c.runs, documents: { unjudged: async () => unjudged } }, c.accountId, { at: c.platform.clock.now(), zone: null, mayRead: true, answering: [{ is: 'own', id, at: AT, text: 'And now?' }], carried: [], now: null, questionPrefix: 'LEGAN_ASKS:' }))
  const [judged, waiting] = [await given([]), await given(['d-1'])]
  assert.match(judged.prompt, /d-1 \| document \| Memo/)
  assert.match(waiting.prompt, /d-1 \| document \| name left out/)
  assert.doesNotMatch(waiting.prompt, /Memo/)
  assert.deepEqual([judged.ownOnly, waiting.ownOnly], [true, true])
})

test('a daily message names own work by its title and work of someone else by its id', async t => {
  const c = await proposing(t)
  await c.item('ISS-1', false)
  await c.item('ISS-2', true, { title: 'Hyacinth order' })
  const id = await c.write('And now?')
  const given = async (key: string, items: string[]) => {
    await c.say(key, { origin: 'outside', content: { files: [], items } })
    return c.db.tx(tx => writePrompt(tx, { records: c.records, work: c.runs, documents: { unjudged: async () => [] } }, c.accountId, { at: c.platform.clock.now(), zone: null, mayRead: true, answering: [{ is: 'own', id, at: AT, text: 'And now?' }], carried: [], now: null, questionPrefix: 'LEGAN_ASKS:' }))
  }
  const [monday, tuesday] = [await given('monday', ['ISS-1']), await given('tuesday', ['ISS-1', 'ISS-2'])]
  assert.match(tuesday.prompt, /1\. ISS-1 \| todo \| Client letter\n2\. ISS-2 \| todo \| name left out/)
  assert.doesNotMatch(tuesday.prompt, /Hyacinth/)
  assert.deepEqual([monday.ownOnly, tuesday.ownOnly], [true, true])
})

for (const listed of [false, true]) test(listed ? 'a short “yes” takes the proposal when “Now” shows the step without the Factory notice’s title' : 'after a Factory notice whose title stays out of the prompt, a short “yes” takes the proposal', async t => {
  const c = await proposing(t)
  await c.say('notice', { origin: 'outside', text: 'WO-1 Reminder job is finished.' })
  if (listed) c.work.needs = [{ ...need(null), title: 'Reminder job' }]
  const one = await c.turn('Cut the memo. Ask me first.')
  assert.doesNotMatch(one.run.prompt, /Reminder job|WO-1/)
  if (listed) assert.match(one.run.prompt, /no id, name left out: Finish it/)
  await one.reply(`${CUTS}\nLEGAN_ASKS: Is that fine?`)
  assert.match(await (await c.turn('Yes, do that')).start(), /^Noted, and what you proposed goes with it\./)
})

for (const words of ['Yes', 'No', 'Yes, do that']) for (const to of ['an older proposal', 'a used proposal', 'a message with none', ...(words === 'No' ? [] : ['the open proposal' as const])] as const) test(`“${words}” as a reply to ${to} ${to === 'the open proposal' ? 'is about that one' : 'hands over nothing'}`, async t => {
  const c = await proposing(t)
  const newest = async () => (await c.history()).findLast(entry => entry.author === 'legan')?.id ?? ''
  const line = await c.say('line', { ownOnly: true, text: 'The memo is finished.' })
  c.at(1000)
  await c.propose()
  const first = await newest()
  if (to === 'a used proposal') {
    const yes = await c.turn('Yes, do that', { repliesTo: first })
    assert.match(await yes.start(), /goes with it\./)
    await yes.reply('All right.')
  } else await c.propose()
  const before = c.taken.length
  const turn = await c.turn(words, { repliesTo: { 'an older proposal': first, 'a used proposal': first, 'a message with none': line, 'the open proposal': await newest() }[to] })
  const noted = await turn.start()
  if (to === 'the open proposal') return assert.match(noted, /^Noted, and what you proposed goes with it\./)
  assert.match(noted, /^REFUSED: The person’s short answer is about the message it replies to/)
  await turn.reply('LEGAN_ASKS: What should I do, in one sentence?')
  assert.equal(c.taken.length, before)
  assert.deepEqual(c.kept(), ['other_message'])
})

test('a whole request that is a reply to an older message starts without the open proposal', async t => {
  const c = await proposing(t)
  const line = await c.say('line', { ownOnly: true, text: 'The memo is finished.' })
  c.at(1000)
  await c.propose()
  const turn = await c.turn('Make the memo one page', { repliesTo: line })
  assert.match(await turn.start(), /^Noted, but/)
  await turn.reply('All right.')
  assert.equal(c.taken.length, 1)
  assert.equal(await c.handed(c.taken.flat()), 'alone')
})

for (const words of ['yes', 'no'] as const) test(`“${words}” as a reply answers Legan’s question before it starts only when it is a reply to that question`, async t => {
  for (const there of [true, false]) {
    const c = await asking(t)
    const line = await c.say('line', { ownOnly: true, channel: 'app', text: 'The memo is finished.' })
    c.at(1000)
    const step = await c.ask('Write a plan')
    await c.write(words, { channel: 'app', repliesTo: there ? step : line })
    assert.deepEqual([there, c.taken.length], [there, there && words === 'yes' ? 1 : 0])
    if (there) continue
    assert.equal(await c.open('step'), step)
    c.at(1000)
    await c.handle.look()
    const [run] = await c.computer.poll()
    const { rows } = await c.db.query<{ id: string }>("select id from bot_entries where text = 'Write a plan'")
    const res = await c.app.request(run?.tools?.path ?? '', { method: 'POST', headers: { authorization: `Bearer ${run?.tools?.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'start_work', arguments: { messages: [rows[0]?.id] } } }) })
    assert.match(await res.text(), /short answer is about the message it replies to/)
  }
})

for (const between of ['a notice', 'another message'] as const) for (const pointed of [true, false]) test(`after ${between}, “yes” ${pointed ? 'as a reply to Legan’s question before it starts, starts the work once' : 'on its own goes to Legan’s next answer'}`, async t => {
  const c = await asking(t)
  const step = await c.ask('Write a plan')
  if (between === 'a notice') await c.say('late', { ownOnly: true, channel: 'app', text: 'The memo is finished.' })
  else await c.write('And how are you?', { channel: 'app' })
  c.at(1000)
  await c.write('yes', { channel: 'app', ...(pointed && { repliesTo: step }) })
  const { answer } = (await c.history()).find(entry => entry.id === step) ?? {}
  assert.deepEqual([c.taken.length, answer ?? null], pointed ? [1, 'yes'] : [0, null])
})

test('“Yes” as a reply to a proposal takes it, also after a notice, and “Yes” on its own does not', async t => {
  for (const pointed of [true, false]) {
    const c = await proposing(t)
    await c.propose()
    const proposal = (await c.history()).findLast(entry => entry.author === 'legan')?.id ?? ''
    await c.say('late', { ownOnly: true, text: 'The memo is finished.' })
    c.at(1000)
    const yes = await c.turn('Yes', { ...(pointed && { repliesTo: proposal }) })
    assert.match(await yes.start(), pointed ? /^Noted, and what you proposed goes with it\./ : SHORT)
    await yes.reply('All right.')
    assert.equal(c.taken.length, pointed ? 1 : 0)
  }
})

const UNKNOWN = 'telegram:1:2:9999'

test('“Yes” as a reply to a message that Legan doesn’t have starts nothing and approves nothing', async t => {
  const c = await proposing(t)
  await c.propose()
  const yes = await c.turn('Yes', { repliesToRef: UNKNOWN })
  assert.match(await yes.start(), /^REFUSED: The person’s short answer is about the message it replies to/)
  const a = await asking(t)
  const step = await a.ask('Write a plan')
  await a.write('yes', { repliesToRef: UNKNOWN })
  assert.deepEqual([a.taken.length, (await a.history()).find(entry => entry.id === step)?.answer], [0, null])
})

test('“yes” as a reply to the answer that stands above Legan’s question answers that question', async t => {
  for (const above of [true, false]) {
    const c = await asking(t)
    const one = await c.turn('Write a plan', { channel: 'app' })
    await one.start()
    await one.use('read_work', { id: 'ISS-1' })
    await one.reply('Here is what the letter says.')
    const other = await c.say('line', { ownOnly: true, channel: 'app', text: 'The memo is finished.' })
    const text = (await c.history()).find(entry => entry.text === 'Here is what the letter says.')?.id ?? ''
    c.at(1000)
    await c.write('yes', { channel: 'app', repliesTo: above ? text : other })
    assert.deepEqual([above, c.taken.length], [above, above ? 1 : 0])
  }
})

test('a short answer to another message holds back only itself, not a whole request beside it', async t => {
  const c = await proposing(t)
  const line = await c.say('line', { ownOnly: true, text: 'The memo is finished.' })
  c.at(1000)
  await c.write('Yes', { repliesTo: line })
  assert.match(await (await c.turn('Write a plan for the team day')).start(), /^Noted\. /)
})

test('“Yes” as a reply to a message of the same answer still takes the proposal', async t => {
  const c = await proposing(t)
  await c.propose()
  const first = await c.write('Yes')
  assert.match(await (await c.turn('OK', { repliesTo: first })).start(), /^Noted, and what you proposed goes with it\./)
})

test('a whole request as a reply stays behind only when the message was a question', async t => {
  for (const was of ['a question', 'a line'] as const) {
    const c = await proposing(t)
    const line = await c.say('line', { ownOnly: true, text: 'The memo is finished.' })
    c.at(1000)
    await c.propose()
    const question = (await c.history()).findLast(entry => entry.author === 'legan')?.id ?? ''
    await (await c.turn('No')).reply('All right.')
    const next = await c.turn('Make the memo one page', { repliesTo: was === 'a question' ? question : line })
    assert.match(await next.start(), was === 'a question' ? /^Noted, but/ : /^Noted\. /)
  }
})

test('an agreement stays in the chat but its proposal needs the document to start work', async t => {
  const c = await proposing(t)
  await c.doc('d-1')
  await c.propose(async one => assert.match(await one.use('read_work', { id: 'd-1' }), /30 days/))
  const yes = await c.turn('Yes')
  assert.match(await yes.start(), /goes with it/)
  await yes.reply('All right.')
  const [keys = []] = c.taken
  assert.match(String(await c.handed(keys)), /I would cut/)
  const [deleted] = await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'remove-doc', op: 'delete', collection: 'documents', id: 'd-1' }])
  assert.equal(deleted?.status, 'applied')
  assert.equal(await c.db.tx(tx => c.handle.standing(tx, c.accountId, [{ agreed: true, keys }])), true)
  await assert.rejects(c.handed(keys), /What this work was started from can’t be read now/)
})

test('a proposal based on an issue and one document needs that document to start work', async t => {
  const c = await proposing(t)
  await c.item('ISS-1', false)
  await c.doc('d-1')
  await c.propose(async one => {
    await one.use('read_work', { id: 'ISS-1' })
    assert.match(await one.use('read_work', { id: 'd-1' }), /30 days/)
  })
  const yes = await c.turn('Yes')
  assert.match(await yes.start(), /goes with it/)
  await yes.reply('All right.')
  const keys = c.taken.flat()
  const found = await c.db.tx(tx => c.handle.proposed(tx, c.accountId, keys))
  assert.ok(found && typeof found === 'object' && found.given.includes('ISS-1') && found.given.includes('d-1'))
  const [deleted] = await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'remove-doc', op: 'delete', collection: 'documents', id: 'd-1' }])
  assert.equal(deleted?.status, 'applied')
  await assert.rejects(c.handed(keys), /can’t be read now/)
})

test('what work was agreed to stands while the proposal and the answer to it are there', async t => {
  const c = await proposing(t)
  await c.propose()
  const yes = await c.turn('Yes')
  assert.match(await yes.start(), /goes with it/)
  await yes.reply('All right.')
  const plain = await c.turn('Write a letter')
  await plain.start()
  await plain.reply('All right.')
  const [keys = [], own = []] = c.taken
  const standing = (accountId: typeof c.accountId, ...works: Parameters<typeof c.handle.standing>[2]) => c.db.tx(tx => c.handle.standing(tx, accountId, works))
  assert.equal(await standing(c.accountId, { agreed: true, keys }), true)
  assert.equal(await standing(c.accountId, { agreed: true, keys: ['beside', ...keys] }), true, 'one of its messages leads to it')
  assert.equal(await standing(c.accountId, { agreed: false, keys: own }), true, 'work without a proposal')
  assert.equal(await standing(c.accountId, { agreed: false, keys: own }, { agreed: true, keys }), true, 'each work counts')
  const other = await testSignIn(c.app, c.platform, 'binh@khachhang.vn')
  assert.deepEqual([await standing(other.accountId, { agreed: true, keys }), await standing(other.accountId, { agreed: false, keys })], [false, true], 'rows of another account are not seen')
})

for (const [what, statement] of [
  ['its list names', "update bot_entries set content = jsonb_set(content, '{behind}', '[\"PAY-1\"]') where kind = 'question'"],
  ['only its text names', "update bot_entries set text = text || ' as in PAY-1', content = jsonb_set(content, '{behind}', '[]') where kind = 'question'"],
] as const) test(`what work was agreed to stands while Legan may read the issue that ${what}`, async t => {
  const c = await proposing(t)
  await c.item('PAY-1', false)
  const agreed = async (change?: string) => {
    await c.propose()
    if (change) await c.db.query(change)
    const yes = await c.turn('Yes')
    assert.match(await yes.start(), /goes with it/)
    await yes.reply('All right.')
    return { agreed: true, keys: c.taken.at(-1) ?? [] }
  }
  const plain = await agreed()
  const named = await agreed(`${statement} and seq = (select max(seq) from bot_entries where kind = 'question')`)
  const asked: string[][] = []
  const { closedRefs } = c.records
  c.records.closedRefs = (accountId, refs, options) => {
    asked.push(refs.map(({ id }) => id))
    return closedRefs(accountId, refs, options)
  }
  const standing = async (...works: Parameters<typeof c.handle.standing>[2]) => {
    asked.length = 0
    return [await c.db.tx(tx => c.handle.standing(tx, c.accountId, works)), asked.length]
  }
  const mark = (importedPrivate: boolean) => c.records.mutate(c.accountId, 'browser', [{ mutationId: `mark-${importedPrivate}`, op: 'patch', collection: 'issues', id: 'PAY-1', data: { importedPrivate } }])
  assert.deepEqual(await standing(named, plain), [true, 1], 'one question for all of them')
  await mark(true)
  assert.deepEqual(await standing(plain, named), [false, 1])
  assert.deepEqual(await standing(plain), [true, 1], 'other work keeps its own answer')
  assert.deepEqual(await standing(named, { agreed: true, keys: ['none'] }), [false, 0], 'nothing more is asked once one doesn’t stand')
  assert.deepEqual(await standing({ agreed: false, keys: ['none'] }), [true, 0], 'nothing is asked without a proposal')
  await mark(false)
  assert.deepEqual(await standing(named, plain), [true, 1])
})

const turnOff = async (c: Setup) => assert.equal((await c.app.request('/api/bot/notices', { method: 'PATCH', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ mayRead: false }) })).status, 200)

test('what Legan proposed before reading was turned off goes with no work that is asked for later, and stays with work asked for before', async t => {
  const later = await proposing(t)
  await later.propose()
  await turnOff(later)
  const yes = await later.turn('Yes')
  assert.doesNotMatch(yes.run.prompt, /The history|Is that fine/)
  assert.match(await yes.start(), SHORT)
  await yes.reply('All right.')
  assert.deepEqual(later.kept(), ['not_recalled'])
  assert.deepEqual(later.taken, [])

  const before = await proposing(t)
  await before.propose()
  const agreed = await before.turn('Yes')
  await agreed.start()
  await agreed.reply('All right.')
  await turnOff(before)
  assert.match(await before.handed(before.taken[0] ?? []) ?? '', /The history/)
})

test('a plain yes that replies to an older message is not tied to the newest question', async t => {
  const c = await proposing(t)
  await c.item('ISS-1', false)
  await c.propose()
  const { rows } = await c.db.query<{ id: string }>("select id from bot_entries where kind = 'question'")
  await c.propose()
  const yes = await c.turn('Yes, do that', { repliesTo: rows[0]?.id ?? '' })
  assert.match(await yes.use('continue_work', { item: 'ISS-1', messages: [yes.id] }), SHORT)
  await yes.reply('All right.')
  assert.deepEqual((await c.db.query("select item_id from bot_steps where state = 'taken'")).rows, [])
})

const asksToSend = async (t: TestContext) => {
  const c = await proposing(t)
  await c.item('ISS-1', false)
  await c.item('ISS-2', false)
  await (await c.turn('What is late?')).reply('One letter is late.\nLEGAN_ASKS: Should I send ISS-2?')
  const own = async (value: boolean | null) => assert.equal((await c.db.query("update bot_entries set own_only = $1 where kind = 'question'", [value])).rowCount, 1)
  const placed = async () => (await c.db.query<{ item_id: string | null }>("select item_id from bot_steps where state = 'taken'")).rows.map(row => row.item_id)
  return { ...c, own, placed }
}

for (const [what, value] of [['is not only the person’s own', false], ['has no record', null]] as const) test(`a question that ${what} chooses no place, and a plain yes to it alone starts nothing in an item`, async t => {
  const c = await asksToSend(t)
  await c.own(value)
  const yes = await c.turn('Yes, do that')
  for (const item of ['ISS-1', 'ISS-2']) assert.match(await yes.use('continue_work', { item, messages: [yes.id] }), /^REFUSED: The person’s short answer/)
  await yes.reply('Please write it in one sentence.')
  assert.deepEqual(await c.placed(), [])
})

for (const value of [true, false]) test(`a plain yes after a newer message of Legan starts nothing: the older question ${value ? 'is the person’s own' : 'holds other words too'}`, async t => {
  const c = await asksToSend(t)
  await c.own(value)
  await c.say('later', { itemId: 'ISS-1', text: 'All of it?' })
  c.at(1000)
  const yes = await c.turn('Yes, do that')
  assert.match(await yes.use('continue_work', { item: 'ISS-1', messages: [yes.id] }), SHORT)
  await yes.reply('All right.')
  assert.deepEqual(await c.placed(), [])
})

test('a yes that was carried in from an earlier turn goes where it was put, and one of this turn is tied', async t => {
  const c = await asksToSend(t)
  const earlier = await c.write('Yes, do that')
  const yes = await c.turn('Yes, do it')
  assert.equal((await c.db.query("update bot_entries set answer = $1 where kind = 'question'", [yes.id])).rowCount, 1)
  assert.equal((await c.db.query("update bot_turns set carried = array[$1] where state = 'running'", [earlier])).rowCount, 1)
  assert.equal((await c.db.query('delete from bot_turn_entries where entry_id = $1', [earlier])).rowCount, 1)
  assert.match(await yes.use('continue_work', { item: 'ISS-1', messages: [earlier] }), /^Noted, and what you proposed goes with it\./)
  assert.match(await yes.use('continue_work', { item: 'ISS-1', messages: [yes.id] }), /^Noted as new work, not in ISS-1:/)
  await yes.reply('All right.')
  assert.deepEqual((await c.placed()).toSorted(), ['ISS-1', null])
})

type Said = string | { reply: string }

async function answering(t: TestContext, messages: readonly Said[]) {
  const c = await proposing(t)
  await c.propose()
  const question = (await c.history()).findLast(entry => entry.kind === 'question')?.id ?? ''
  const all = messages.map(said => (typeof said === 'string' ? { text: said, when: {} } : { text: said.reply, when: { repliesTo: question } }))
  const ids: string[] = []
  for (const { text, when } of all.slice(0, -1)) ids.push(await c.write(text, when))
  const { text, when } = all.at(-1) ?? { text: '', when: {} }
  const turn = await c.turn(text, when)
  ids.push(turn.id)
  const agreed = async () => ids.indexOf((await c.history()).find(entry => entry.id === question)?.answer ?? '')
  const remove = async (n: number) => assert.ok((await c.app.request(`/api/bot/entries/${ids[n]}`, { method: 'DELETE', headers: c.headers })).ok)
  const taken = async () => {
    assert.match(await turn.use('start_work', { messages: ids }), /^Noted, and what you proposed goes with it\./)
    await turn.reply('All right.')
    return stands()
  }
  const stands = () => c.db.tx(tx => c.handle.standing(tx, c.accountId, [{ agreed: true, keys: c.taken.at(-1) ?? [] }]))
  return { ...c, ids, question, turnOf: turn, agreed, delete: remove, taken, stands }
}

for (const [messages, agrees] of [
  [['And add a title', 'Yes'], 1],
  [['Yes', 'And add a title'], 0],
  [['Thêm tiêu đề nữa', 'Đồng ý'], 1],
  [['Có, sửa đi nhé', 'Thêm tiêu đề nữa'], 0],
] as const) for (const other of [false, true]) test(`work agreed to in “${messages.join('” and “')}” ${other ? 'stands without the message beside the yes' : 'stands no longer without the yes'}`, async t => {
  const c = await answering(t, messages)
  assert.equal(await c.taken(), true)
  await c.delete(other ? 1 - agrees : agrees)
  assert.equal(await c.stands(), other)
})

for (const [what, messages, agrees] of [
  ['a plain yes before one with more words', ['Yes, but keep the proof', 'OK'], 1],
  ['the first when a later one says more than yes', ['And add a title', 'Yes, but keep the proof'], 0],
  ['the first when a later one says more than yes in Vietnamese', ['Thêm tiêu đề nữa', 'Được, nhưng giữ phần chứng minh'], 0],
  ['the first of two', ['Yes', 'OK'], 0],
  ['the one that replies to the question, of two', ['Yes', { reply: 'OK' }], 1],
  ['a plain yes before a reply with more words', ['Yes', { reply: 'Yes, but keep the proof' }], 0],
  ['no question', ['Yes?', 'OK, and the title?', 'Sure'], 2],
  ['the first when none says yes', ['In the memo too', 'And add a title'], 0],
  ['the first when the later one asks too', ['And add a title', 'Yes, do that. Can you cut the end?'], 0],
  ['the first when none says yes, also beside a reply', ['In the memo too', { reply: 'And add a title' }], 0],
] as const) test(`of the messages that answer a question, the one that agrees is ${what}, and the work gets the proposal`, async t => {
  const c = await answering(t, messages)
  assert.equal(await c.agreed(), agrees)
  assert.match(await c.turnOf.start(), /^Noted, and what you proposed goes with it\./)
})

test('a message from before the question is never the one that agrees to it', async t => {
  const c = await proposing(t)
  const before = await c.turn('OK')
  await before.reply(`${CUTS}\nLEGAN_ASKS: Is that fine?`)
  const next = await c.turn('In the memo too')
  assert.equal((await c.history()).find(entry => entry.kind === 'question')?.answer, next.id)
  assert.match(await next.use('start_work', { messages: [before.id, next.id] }), /^Noted, and what you proposed goes with it\./)
})

test('an answer that was stored under the first message of its turn keeps that message', async t => {
  const c = await answering(t, ['And add a title', 'Yes'])
  assert.equal((await c.db.query('update bot_entries set answer = $1 where id = $2', [c.ids[0], c.question])).rowCount, 1)
  assert.equal(await c.taken(), true)
  await c.delete(0)
  assert.equal(await c.stands(), false)
})

for (const reply of [false, true]) test(`only the person’s own words agree, also beside a forwarded yes${reply ? ' that replies to the question' : ''}`, async t => {
  const c = await proposing(t)
  await c.propose()
  const question = (await c.history()).findLast(entry => entry.kind === 'question')?.id ?? ''
  const title = await c.write('And add a title')
  const forwarded = await c.db.tx(async tx => {
    const at = c.platform.clock.now()
    const id = await c.handle.record(tx, c.accountId, { key: 'forwarded', channel: 'telegram', kind: 'message', author: 'person', origin: 'outside', text: 'OK', content: { files: [] }, ...(reply && { belongsTo: question }), at })
    await c.handle.hear(tx, c.accountId, 'forwarded', 'turn', at)
    return id
  })
  c.at(5000)
  const yes = await c.turn('Yes')
  const { rows } = await c.db.query<{ id: string }>('select m.entry_id as id from bot_turn_entries m join bot_entries e on e.id = m.entry_id where e.id = any($1) order by e.at, e.seq', [[title, forwarded, yes.id]])
  assert.deepEqual(rows.map(row => row.id), [title, forwarded, yes.id])
  assert.equal((await c.history()).find(entry => entry.id === question)?.answer, yes.id)
  assert.match(await yes.start(), /^Noted, and what you proposed goes with it\./)
})

const nowOf = (prompt: string): string => prompt.split('\n\nAnswer these now.')[1] ?? ''
const answersLine = (message: string) => new RegExp(`message ${message}:\\n  [^\\n]*\\nMessage ${message} answers your question:\\n<<<MATERIAL mark:([0-9a-f]{16}) your message, [^\\n]*>>>\\nI would cut:\\n1\\. The history\\n2\\. The proof\\n\\nIs that fine\\?\\n<<<END mark:\\1>>>`)

for (const words of ['Yes', 'Yes, do that', 'Có, sửa đi.', 'No', 'không cần']) test(`“${words}” stands with the question it answers, once`, async t => {
  const c = await proposing(t)
  await c.propose()
  const turn = await c.turn(words)
  assert.match(nowOf(turn.run.prompt), answersLine(turn.id))
  assert.equal(turn.run.prompt.split('The history').length, 2)
  assert.doesNotMatch(nowOf(turn.run.prompt), /is a reply/)
  assert.match(await turn.start(), /^Noted, and what you proposed goes with it\./)
})

const patched = async (c: Setup, id: string, data: object) => assert.equal((await c.records.mutate<string>(c.accountId, 'browser', [{ mutationId: `patched:${id}`, op: 'patch', collection: 'documents', id, data }]))[0]?.status, 'applied')
const setAsked = (c: Setup, change: string) => c.db.query(`update bot_entries set ${change} where kind = 'question'`)
const WITHOUT: Record<string, { why: string | null; after(c: Setup): Promise<unknown> }> = {
  'has no record of its own': { why: 'no_record', after: c => setAsked(c, 'own_only = null') },
  'came from an answer that read someone else’s words': { why: 'touched', after: c => setAsked(c, 'own_only = false') },
  'holds someone else’s words': { why: 'touched', after: c => setAsked(c, "origin = 'outside'") },
  'is from before reading was turned off': { why: 'not_recalled', after: turnOff },
  'has a later message of Legan after it': { why: 'not_last_word', after: c => c.say('later', { ownOnly: true, text: 'Your report is ready.' }) },
  'names a document that is closed now': {
    why: 'closed',
    async after(c) {
      await c.item('SHUT-1', false, { importedPrivate: true })
      await patched(c, 'doc-1', { issue: 'SHUT-1' })
    },
  },
  'is deleted': { why: null, after: c => c.db.query("delete from bot_entries where kind = 'question'") },
  'ran out of time': { why: null, after: async c => c.at(25 * 60 * 60_000) },
}

for (const [what, { why, after }] of Object.entries(WITHOUT)) for (const words of ['Yes', 'No']) test(`“${words}” stands with no question when the newest one ${what}, and no proposal goes along`, async t => {
  const c = await proposing(t)
  await c.doc('doc-1')
  await (await c.turn('Cut the memo. Ask me first.')).reply(`${CUTS}\nLEGAN_ASKS: Is that fine for doc-1?`)
  await after(c)
  c.at(1000)
  await c.computer.beat()
  const turn = await c.turn(words)
  assert.doesNotMatch(nowOf(turn.run.prompt), /answers your question|The history|Is that fine/)
  const told = await turn.start()
  assert.doesNotMatch(told, /goes with it\./)
  if (words === 'Yes' && why) {
    assert.match(told, SHORT)
    await turn.reply('All right.')
    assert.deepEqual(c.taken, [])
  }
  assert.deepEqual(c.kept(), why ? [why] : [])
})

for (const words of ['Yes, but keep the date', 'Yes, the first one', 'Yes?', 'No, only the proof', 'Cut the history']) test(`“${words}” says more than yes or no, and stands with no question`, async t => {
  const c = await proposing(t)
  await c.propose()
  const { run } = await c.turn(words)
  assert.doesNotMatch(nowOf(run.prompt), /answers your question|The history/)
  assert.match(run.prompt, /The history/)
})

test('a “Yes” with a file stands with no question', async t => {
  const c = await proposing(t)
  await c.propose()
  const id = await c.write('Yes')
  await c.db.query(`update bot_entries set content = '{"files": [{"name": "plan.txt"}]}' where id = $1`, [id])
  c.at(1000)
  await c.handle.look()
  const [run] = await c.computer.poll()
  assert.ok(run)
  assert.doesNotMatch(run.prompt, /answers your question/)
})

for (const to of ['an older message', 'the question itself']) test(`a “Yes” that is a reply to ${to} has only the line of a reply`, async t => {
  const c = await proposing(t)
  const line = await c.say('line', { ownOnly: true, text: 'The memo is finished.' })
  c.at(1000)
  await c.propose()
  const question = (await c.history()).findLast(entry => entry.kind === 'question')?.id
  const turn = await c.turn('Yes', { repliesTo: to === 'an older message' ? line : question ?? '' })
  const now = nowOf(turn.run.prompt)
  assert.ok(now.includes(`Message ${turn.id} is a reply to:\n`))
  assert.equal(now.includes('The memo is finished.'), to === 'an older message')
  assert.equal(now.includes('The history'), to === 'the question itself')
  assert.doesNotMatch(now, /answers your question/)
})

test('a reply elsewhere beside a yes keeps the proposal out of the work and away from the yes', async t => {
  const c = await proposing(t)
  const line = await c.say('line', { ownOnly: true, text: 'The memo is finished.' })
  c.at(1000)
  await c.propose()
  const yes = await c.write('Yes')
  c.at(1000)
  const turn = await c.turn('Make it one page', { repliesTo: line })
  assert.doesNotMatch(nowOf(turn.run.prompt), /answers your question|The history/)
  assert.match(await turn.use('start_work', { messages: [yes] }), /^Noted, but/)
})

for (const outside of [false, true]) test(`a question that names ${outside ? 'a document marked since' : 'an own document'} counts the same with a “Yes” to it as with a reply`, async t => {
  const seen = []
  for (const isReply of [false, true]) {
    const c = await proposing(t)
    await c.doc('doc-1')
    await (await c.turn('Cut the memo. Ask me first.')).reply('LEGAN_ASKS: Should I cut doc-1?')
    if (outside) await patched(c, 'doc-1', { outside: true })
    const question = (await c.history()).findLast(entry => entry.kind === 'question')?.id ?? ''
    const { run } = await c.turn('Yes', { ...(isReply && { repliesTo: question }) })
    if (outside && !isReply) assert.doesNotMatch(nowOf(run.prompt), /Should I cut doc-1|answers your question/)
    else assert.ok(nowOf(run.prompt).includes(`Should I cut doc-1?\n\nThe work it names:\ndoc-1 | document | ${outside ? 'name left out' : 'Memo'}`))
    if (outside) assert.doesNotMatch(run.prompt, /Memo/)
    seen.push((await c.db.query("select own_only, behind from bot_turns where state = 'running'")).rows[0])
  }
  assert.deepEqual(seen, [{ own_only: true, behind: ['doc-1'] }, { own_only: true, behind: ['doc-1'] }])
})

for (const named of [false, true]) test(`with reading turned off, a “Yes” stands with ${named ? 'no question whose words are left out' : 'the question it answers'}`, async t => {
  const c = await proposing(t)
  await c.item('ISS-7', false)
  await turnOff(c)
  await (await c.turn('Cut the memo. Ask me first.')).reply(`${CUTS}\nLEGAN_ASKS: Is that fine?`)
  if (named) await setAsked(c, `content = content || '{"items": ["ISS-7"]}'`)
  const turn = await c.turn('Yes')
  if (named) assert.doesNotMatch(turn.run.prompt, /answers your question|The history/)
  else assert.match(nowOf(turn.run.prompt), answersLine(turn.id))
})

for (const messages of [['Yes', 'OK'], ['Make it one page', 'Yes'], ['Yes', 'Make it one page']]) test(`the question stands beside the stored answer in “${messages.join('” and “')}”`, async t => {
  const c = await answering(t, messages)
  const index = await c.agreed()
  assert.ok(index >= 0)
  const now = nowOf(c.turnOf.run.prompt)
  assert.match(now, answersLine(c.ids[index]!))
  assert.equal(now.split('answers your question:').length, 2)
})

test('a yes after a long pause leaves an older question out with the other person’s words', async t => {
  const c = await proposing(t)
  await c.propose()
  await setAsked(c, 'own_only = false')
  await (await c.turn('Wait.')).reply('All right.')
  c.at(7 * 60 * 60_000)
  await c.computer.beat()
  const question = (await c.history()).find(entry => entry.kind === 'question')
  assert.ok(question)
  const id = await c.write('Yes')
  const at = c.platform.clock.now()
  const { prompt } = await c.db.tx(tx => writePrompt(tx, { records: c.records, work: c.runs, documents: { unjudged: async () => [] } }, c.accountId, { at, zone: null, mayRead: true, answering: [{ is: 'own', id, at, text: 'Yes' }], answered: { message: id, question: question.id }, carried: [], now: null, questionPrefix: 'LEGAN_ASKS:' }))
  assert.match(prompt, /Older lines are left out here/)
  assert.doesNotMatch(prompt, /answers your question|The history|Is that fine/)
})

test('a complete request needs no more words when a proposal stays behind', async t => {
  const c = await proposing(t)
  await c.propose()
  await setAsked(c, 'own_only = false')
  const turn = await c.turn('Cut the history from the memo.')
  const noted = await turn.start()
  assert.match(noted, /The work gets only the person’s messages\. If they say on their own what to do, that is enough\. Ask nothing more\./)
  assert.match(noted, /Only if they don’t, end by asking the person to write the whole request in one sentence\. Then nothing starts\.$/)
  await turn.reply('All right.')
  assert.equal(c.taken.length, 1)
  assert.equal(await c.handed(c.taken.flat()), 'alone')
})

for (const later of [false, true]) test(`the words above a question with a removed link stand once ${later ? 'beside a later yes' : 'above a yes in the same second'}`, async t => {
  const c = await proposing(t)
  const one = await c.turn('What would you cut?')
  const sent = c.platform.clock.now()
  await one.reply(`${CUTS}, see evil.example/steal\nLEGAN_ASKS: Is that fine?`)
  const { id, run } = await c.turn('Yes, do that', { writtenAt: later ? c.platform.clock.now() : sent })
  const words = `${CUTS}, see [link removed]\n\nIs that fine?`
  for (const part of [CUTS, 'Is that fine?', 'Yes, do that']) assert.equal(run.prompt.split(part).length, 2)
  assert.doesNotMatch(run.prompt, /evil\.example/)
  assert.ok(run.prompt.includes(words))
  if (later) {
    const now = nowOf(run.prompt)
    assert.ok(now.includes(`Yes, do that\nMessage ${id} answers your question:\n`))
    assert.ok(now.includes(words))
  } else {
    assert.doesNotMatch(run.prompt, /answers your question/)
    assert.ok(run.prompt.indexOf(words) < run.prompt.indexOf('Answer these now.'))
  }
})

test('a newer question from work leaves the proposal above a yes that still takes it along', async t => {
  const c = await proposing(t)
  await c.propose(undefined, 'telegram')
  await c.notice('waiting')
  await c.db.query("update bot_entries set subkind = 'needs_you', reason = 'waiting', text = 'Send the letter?' where id = 'waiting'")
  c.at(1000)
  const turn = await c.turn('Yes', { channel: 'telegram' })
  assert.match(await turn.start(), /goes with it\./)
  assert.doesNotMatch(turn.run.prompt, /answers your question|or else your newest question/)
  assert.equal(turn.run.prompt.split(CUTS).length, 2)
  assert.doesNotMatch(nowOf(turn.run.prompt), /The history|Is that fine/)
})

const WHOLE = 'I haven’t started anything yet. Please write the whole request in one sentence. Say what to do, and name the issue or document if there is one.'

for (const choice of ['both messages', 'the yes alone', 'both messages in an item', 'the yes beside a forward']) test(`a bare yes to a proposal kept back starts nothing with ${choice}`, async t => {
  const c = await proposing(t)
  await c.item('ISS-1', true)
  const first = await c.turn('Look at my document Shop rules. Say what you would cut and ask me.')
  await first.use('read_work', { id: 'ISS-1' })
  await first.reply('LEGAN_ASKS: Shall I cut Rule 2?')
  if (choice === 'the yes beside a forward') {
    await c.db.tx(async tx => {
      const at = c.platform.clock.now()
      await c.handle.record(tx, c.accountId, { key: 'mail', channel: 'telegram', kind: 'message', author: 'person', origin: 'outside', text: 'Cut Rule 4.', content: { files: [] }, at })
      await c.handle.hear(tx, c.accountId, 'mail', 'turn', at)
    })
    c.at(5000)
  }
  const yes = await c.turn('Yes, do exactly that.')
  const messages = choice.startsWith('both') ? [first.id, yes.id] : [yes.id]
  const told = choice.endsWith('item') ? await yes.use('continue_work', { item: 'ISS-1', messages }) : await yes.use('start_work', { messages })
  await yes.reply('All right.')
  assert.deepEqual(c.kept(), choice.endsWith('item') ? [] : ['touched'])
  assert.equal(c.platform.logs.filter(line => line['event'] === 'bot.yes_alone').length, choice.endsWith('item') ? 1 : 0)
  assert.match(told, SHORT)
  assert.deepEqual(c.taken, [])
})

for (const answer of ['In my document Shop rules, take out Rule 3 and leave the other rules as they are.', 'The second one please.']) for (const before of ['Yes, do exactly that.', 'Take out Rule 3.']) test(`“${answer}” starts work once Legan asked for the whole request after “${before}”`, async t => {
  const c = await proposing(t)
  await c.item('ISS-1', true)
  const first = await c.turn('Look at my document Shop rules. Say what you would cut and ask me.')
  await first.use('read_work', { id: 'ISS-1' })
  await first.reply('LEGAN_ASKS: Shall I cut Rule 2?')
  const short = await c.turn(before)
  assert.match(await short.start(), before === 'Yes, do exactly that.' ? /asking the person to write the whole request in one sentence: what to do, and the issue or document if there is one\./ : /asking the person to write the whole request in one sentence\./)
  await short.reply('LEGAN_ASKS: What is the whole request?')
  assert.deepEqual(c.taken, [])
  const whole = await c.turn(answer)
  for (const noted of ['Noted. ', 'Noted already. ']) {
    const told = await whole.start()
    assert.ok(told.startsWith(noted), told)
    assert.match(told, /So ask nothing more in this answer\.$/)
    assert.doesNotMatch(told, /whole request/)
  }
  await whole.reply('All right.')
  const { rows } = await c.db.query<{ key: string }>('select key from bot_entries where id = $1', [whole.id])
  assert.deepEqual(c.taken, [rows.map(row => row.key)])
  assert.equal(await c.handed(c.taken.flat()), 'alone')
})

test('a short choice after a proposal kept back may still need the whole request', async t => {
  const c = await proposing(t)
  await c.propose()
  await setAsked(c, 'own_only = false')
  const turn = await c.turn('The second one please.')
  assert.match(await turn.start(), /Only if they don’t, end by asking the person to write the whole request in one sentence\. Then nothing starts\.$/)
  assert.equal(await turn.start(), 'Noted already.')
})

test('a short choice after a yes that took a proposal along may still need the whole request', async t => {
  const c = await proposing(t)
  await c.propose()
  const yes = await c.turn('Yes, do that')
  assert.match(await yes.start(), /goes with it\./)
  await yes.reply('LEGAN_ASKS: Which of the two?')
  assert.deepEqual(c.taken, [])
  await setAsked(c, 'own_only = false')
  const turn = await c.turn('The second one please.')
  assert.match(await turn.start(), /^Noted, but .*Then nothing starts\.$/)
})

for (const split of [false, true]) test(`a yes with a request to cut Rule 3 starts work in ${split ? 'two messages' : 'one message'}`, async t => {
  const c = await proposing(t)
  await c.propose()
  await setAsked(c, 'own_only = false')
  const messages = split ? [await c.write('Yes')] : []
  const turn = await c.turn(split ? 'Cut Rule 3 too.' : 'Yes, and cut Rule 3 too.')
  messages.push(turn.id)
  assert.match(await turn.use('start_work', { messages }), /^Noted, but/)
  await turn.reply('All right.')
  assert.equal(c.taken[0]?.length, messages.length)
  assert.equal(await c.handed(c.taken.flat()), 'alone')
})

test('a yes replying to the later question takes that proposal beside the earlier request', async t => {
  const c = await proposing(t)
  await c.propose()
  const request = await c.turn('Ask me which rule to cut.')
  await request.reply('LEGAN_ASKS: Shall I cut Rule 3?')
  const question = (await c.history()).findLast(entry => entry.kind === 'question')
  assert.ok(question)
  const yes = await c.turn('Yes', { repliesTo: question.id })
  assert.match(await yes.use('start_work', { messages: [request.id, yes.id] }), /goes with it/)
  await yes.reply('All right.')
  assert.match(await c.handed(c.taken.flat()) ?? '', /cut Rule 3/)
})

for (const ending of ['a statement', 'a confirmation', 'another question', 'another step']) test(`a bare yes in steps noted earlier starts nothing after ${ending}`, async t => {
  const c = await proposing(t)
  await c.propose()
  await setAsked(c, 'own_only = false')
  const first = await c.write('Yes')
  const yes = await c.turn('Yes, do that')
  const held = ending === 'a confirmation'
  const { rows: [turn] } = await c.db.query<{ id: string }>("update bot_turns set outside = $1 where state = 'running' returning id", [held])
  assert.ok(turn)
  for (const entry of [first, yes.id]) {
    await c.db.query('insert into bot_steps (id, account_id, turn_id, unhanded) values ($1,$2,$3,$4)', [entry, c.accountId, turn.id, ending !== 'another step' || entry === first])
    await c.db.query('insert into bot_step_entries (entry_id, step_id, account_id) values ($1,$1,$2)', [entry, c.accountId])
  }
  const asked = ending === 'another question'
  await yes.reply(asked ? 'LEGAN_ASKS: What should I do?' : 'All right.')
  const states = async () => (await c.db.query<{ state: string }>('select state from bot_steps where turn_id = $1 order by state', [turn.id])).rows.map(row => row.state)
  if (held) {
    assert.deepEqual(await states(), ['asked', 'asked'])
    await c.write('Yes')
    await c.said()
  }
  const mixed = ending === 'another step'
  assert.deepEqual(await states(), asked ? ['dropped', 'dropped'] : mixed ? ['refused', 'taken'] : ['refused', 'refused'])
  assert.equal(c.taken.length, mixed ? 1 : 0)
  assert.equal((await c.history()).filter(entry => entry.text === WHOLE).length, mixed || asked ? 0 : 1)
})

for (const old of [true, false]) test(`a question ${old ? 'from an answer still being written during the update waits for the whole request' : 'asked after the update, without the mark, accepts a short yes'}`, async t => {
  const c = await proposing(t)
  if (old) {
    await c.db.query("insert into bot_turns (id, account_id, channel, first_at, look_at) values ('turn_before', $1, 'telegram', $2, $2)", [c.accountId, c.platform.clock.now()])
    await c.db.query("update bot_turns set look_at = $1 where id = 'turn_before'", [c.platform.clock.now()])
  }
  await c.propose()
  const yes = await c.turn('Yes')
  const reply = await yes.start()
  if (old) {
    assert.match(reply, SHORT)
    await yes.reply('LEGAN_ASKS: Could you write the whole request in one sentence? Say what to do, and name the issue or document if there is one.')
    assert.deepEqual(c.taken, [])
  } else {
    assert.match(reply, /goes with it/)
    await yes.reply('All right.')
    assert.equal(c.taken.length, 1)
  }
})

for (const [said, stored, isShort] of [['nothing', null, false], ['no', false, false], ['yes', true, true]] as const) test(`an answer keeps what its computer said about the web: ${said}`, async t => {
  const c = await proposing(t)
  const marks = async () => (await c.db.query<{ used_web: boolean | null }>('select used_web from bot_turns where account_id = $1 order by id', [c.accountId])).rows.map(row => row.used_web)
  const first = await c.turn('Cut the memo. Ask me first.')
  assert.deepEqual(await marks(), [false])
  assert.equal(await c.computer.report(first.run, [{ type: 'started' }, { type: 'done', text: `${CUTS}\nLEGAN_ASKS: Is that fine?`, files: [], ...(stored !== null && { usedWeb: stored }) }]), 200)
  await c.said()
  c.at(1000)
  assert.deepEqual(await marks(), [stored])
  assert.match(await (await c.turn('Yes')).start(), isShort ? SHORT : /goes with it/)
})

test('an answer that read something from the web keeps that mark when its computer says no or nothing', async t => {
  for (const said of [undefined, false]) {
    const c = await proposing(t)
    const first = await c.turn('Cut the memo. Ask me first.')
    await c.db.query('update bot_turns set used_web = true where account_id = $1', [c.accountId])
    assert.equal(await c.computer.report(first.run, [{ type: 'started' }, { type: 'done', text: `${CUTS}\nLEGAN_ASKS: Is that fine?`, files: [], ...(said !== undefined && { usedWeb: said }) }]), 200)
    await c.said()
    c.at(1000)
    assert.deepEqual((await c.db.query('select used_web from bot_turns where account_id = $1', [c.accountId])).rows, [{ used_web: true }])
    assert.match(await (await c.turn('Yes')).start(), SHORT)
  }
})
