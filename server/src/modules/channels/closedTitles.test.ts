import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { settleAll } from './testing/chatting.ts'
import type { TelegramCall } from './testing/support.ts'
import { talking } from './testing/talking.ts'

const RULES = 'doc-adss7zcu88o0n4'
const SHUT = 'doc-shut7zcu88o0n4'
const TITLE = 'Office rules'
const BUSY = { status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 1 } } }
const WORDS = Array.from({ length: 900 }, (_, i) => `word${i}`)
const LONG = WORDS.join(' and ')

const wordsIn = (text: string): string[] => text.match(/word\d+/g) ?? []

type Answers = (nth: number) => Promise<typeof BUSY | null> | typeof BUSY | null

async function naming(t: TestContext) {
  const c = await talking(t)
  const { platform, telegramAnswer } = c.s
  let writes = 0
  const put = async (collection: string, id: string, data: Record<string, unknown> | null) => {
    const [result] = await c.records.mutate<string>(c.accountId, 'browser', [{ mutationId: `w-${++writes}`, collection, id, ...(data ? { op: 'put' as const, data } : { op: 'delete' as const }) }])
    assert.equal(result?.status, 'applied')
  }
  const name = (title: string, issue: string | null = null, id = RULES) => put('documents', id, { title, issue, owner: null, body: [{ type: 'p', text: 'Rule 3 says to open at eight.' }] })
  await put('issues', 'SHUT-1', { title: 'Salary', importedPrivate: true, project: null })
  await name(TITLE)
  await name('Salary of An', 'SHUT-1', SHUT)
  const closed = {
    'made private': () => name(TITLE, 'SHUT-1'),
    deleted: () => put('documents', RULES, null),
  }
  const tried: string[] = []
  const arrived: string[] = []
  const answers = (says: Answers) => {
    let nth = 0
    telegramAnswer.next = async (call: TelegramCall) => {
      if (!call.method.startsWith('send') || call.method === 'sendChatAction') return null
      const said = JSON.stringify(call.body)
      tried.push(said)
      const answer = await says(++nth)
      if (!answer) arrived.push(said)
      return answer
    }
  }
  const later = async () => {
    platform.clock.advance(60_000)
    await settleAll(c.s)
  }
  const says = {
    async 'a chat answer'(text: string) {
      await c.write('Look at my rules')
      await (await c.turn()).done(text)
    },
    async 'the result of work'(text: string) {
      telegramAnswer.next = null
      await c.asked('Cut Rule 4')
      await c.settle()
      const [run] = await c.work()
      assert.ok(run)
      return async () => c.computer.finish(run, text)
    },
    async 'a notice'(text: string) {
      const key = `notices:${c.accountId}:2026-12-16:morning`
      await platform.db.tx(async tx => {
        await c.conversation.record(tx, c.accountId, { key, channel: 'telegram', text, author: 'legan', origin: 'outside', kind: 'message', itemId: null, content: { files: [] }, at: platform.clock.now() })
        await platform.outbox.add(tx, 'bot.say', key, { accountId: c.accountId, key, unasked: true })
      })
    },
  }
  const say = async (kind: keyof typeof says, text: string, answer: Answers) => {
    const go = await says[kind](text)
    answers(answer)
    await go?.()
    await settleAll(c.s)
  }
  const keepsRest = async () => (await platform.db.query("select 1 from channels_sends where account_id = $1 and (payload ? 'whole' or payload::text like '%doc-%')", [c.accountId])).rowCount > 0
  const asks = t.mock.method(platform.outbox, 'add')
  const waiting = async () => (await Promise.all(asks.mock.calls.map(({ arguments: [, topic, key] }) => platform.outbox.tries(topic, key)))).filter(tries => tries !== null)
  return { ...c, name, closed, tried, arrived, answers, later, say, keepsRest, waiting }
}

const KINDS = ['a chat answer', 'the result of work', 'a notice'] as const

for (const kind of KINDS) {
  for (const way of ['made private', 'deleted'] as const) {
    test(`no more of ${kind} is sent when a document whose title stands in it was ${way} between two tries`, async t => {
      const c = await naming(t)
      await c.say(kind, `${LONG}. It is in ${RULES}.`, nth => (nth === 2 ? BUSY : null))
      assert.deepEqual([c.arrived.length, await c.keepsRest()], [1, true])
      await c.closed[way]()
      c.answers(() => null)
      await c.later()
      await c.later()
      assert.deepEqual([c.arrived.length, await c.keepsRest()], [1, false])
      assert.doesNotMatch(c.tried.join('\n'), new RegExp(TITLE))
    })
  }

  test(`no more of ${kind} is sent when a document whose title stands in it is deleted while it is sent`, async t => {
    const c = await naming(t)
    await c.say(kind, `${LONG}. It is in ${RULES}.`, async nth => {
      if (nth === 1) await c.closed.deleted()
      return null
    })
    await c.later()
    assert.deepEqual([c.arrived.length, await c.keepsRest()], [1, false])
    assert.doesNotMatch(c.tried.join('\n'), new RegExp(TITLE))
  })

  test(`a document that has another title on the next try changes no words of ${kind}`, async t => {
    const c = await naming(t)
    await c.say(kind, `${RULES} says ${LONG}.`, nth => (nth === 2 ? BUSY : null))
    await c.name(`House rules ${'for everybody '.repeat(8)}`)
    c.answers(() => null)
    await c.later()
    assert.deepEqual(wordsIn(c.arrived.join('\n')), WORDS)
    assert.match(c.arrived[0] ?? '', new RegExp(`${TITLE} says word0`))
    assert.doesNotMatch(c.tried.join('\n'), /House rules/)
  })

  test(`${kind} that says “a document” from the first try on arrives complete on the next try`, async t => {
    const c = await naming(t)
    await c.say(kind, `${LONG}. It is in ${SHUT}.`, nth => (nth === 2 ? BUSY : null))
    c.answers(() => null)
    await c.later()
    assert.deepEqual(wordsIn(c.arrived.join('\n')), WORDS)
    assert.match(c.arrived.join('\n'), /It is in a document\./)
  })
}

for (const length of ['short', 'long'] as const) {
  test(`a ${length} result of work of which nothing has arrived says “a document” once its document is deleted`, async t => {
    const c = await naming(t)
    await c.say('the result of work', `I changed ${RULES}. ${length === 'long' ? LONG : ''}`, () => BUSY)
    assert.equal(c.arrived.length, 0)
    await c.closed.deleted()
    c.tried.length = 0
    c.answers(() => null)
    await c.later()
    assert.match(c.arrived[0] ?? '', /I changed a document\./)
    assert.deepEqual(wordsIn(c.arrived.join('\n')), length === 'long' ? WORDS : [])
    assert.doesNotMatch(c.tried.join('\n'), new RegExp(TITLE))
  })
}

for (const kind of KINDS) {
  test(`${kind} whose document is deleted right before the first message goes out arrives once, complete, with “a document”, and has used no try`, async t => {
    const c = await naming(t)
    const { areReadable } = c.conversation
    let isDeleted = false
    const asked = t.mock.method(c.conversation, 'areReadable', async (...about: Parameters<typeof areReadable>) => {
      if (about[1].includes(RULES) && !isDeleted) {
        isDeleted = true
        await c.closed.deleted()
      }
      return areReadable(...about)
    })
    await c.say(kind, `I changed ${RULES}. ${LONG}`, () => null)
    assert.deepEqual([isDeleted, c.tried.length, await c.waiting()], [true, 0, [{ failures: 0, waits: 0 }]])
    await c.later()
    await c.later()
    asked.mock.restore()
    assert.deepEqual(wordsIn(c.arrived.join('\n')), WORDS)
    assert.match(c.arrived[0] ?? '', /I changed a document\./)
    assert.doesNotMatch(c.tried.join('\n'), new RegExp(TITLE))
    assert.deepEqual([await c.waiting(), await c.keepsRest()], [[], false])
  })
}

test('a notice that ended because its document was deleted is not spoken again', async t => {
  const c = await naming(t)
  await c.say('a notice', `${LONG}. It is in ${RULES}.`, nth => (nth === 2 ? BUSY : null))
  await c.closed.deleted()
  c.tried.length = 0
  c.answers(() => null)
  await c.later()
  assert.deepEqual([c.tried, await c.waiting()], [[], []])
  assert.equal((await c.entries()).find(entry => entry.text?.startsWith('word0'))?.heldBack, 'not_readable')
  await c.later()
  assert.deepEqual(c.tried, [])
})
