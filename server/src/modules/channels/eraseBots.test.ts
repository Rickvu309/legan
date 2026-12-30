import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { DatabaseTimeout, startModules, type ModuleHandle, type Platform } from '../../platform/index.ts'
import { countAccount, eraseAccount, testPlatform } from '../../platform/testing/index.ts'
import { BOT_TOKEN, MODULES, OTHER_TOKEN, sendEmail, setup, signIn } from './testing/support.ts'

const ADDRESS = 'owner@example.test'
const REVOKE = /BotFather.*\/revoke/
const quiet = (module: string) => ({ module, telegram: [], files: 0 })

async function scene(t: TestContext) {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, ADDRESS)
  const second = await testPlatform({ database: s.platform.database, start: s.platform.clock.now(), channels: s.platform.config.channels })
  t.after(() => second.close())
  const platform = { ...second, files: s.platform.files }
  const handles = startModules(MODULES, platform)
  const connect = (token = BOT_TOKEN) => s.handle.connectTelegram(accountId, token)
  const receive = async () => {
    const mail = ['Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=example.test', `From: ${ADDRESS}`, 'Subject: A note', '', 'Keep this note.'].join('\r\n')
    assert.equal((await sendEmail(s, mail, { from: ADDRESS })).status, 202)
  }
  const removed = () => s.telegramCalls.filter(call => call.method === 'deleteWebhook').map(call => call.token)
  const notes: string[] = []
  const tell = (note: string) => void notes.push(note)
  const count = () => countAccount(platform, handles, accountId)
  const erase = async (stop: () => Promise<void> = async () => {}, files: Partial<Platform['files']> = {}) => {
    const last: ModuleHandle = { erase: { stop } }
    await eraseAccount({ ...platform, files: { ...platform.files, ...files } }, [last, ...handles], accountId, { settleMs: 0, stopMs: 0, tell })
    assert.deepEqual(await count(), { rows: {}, rawMails: 0 })
  }
  return { s, platform, accountId, headers, handles, connect, receive, removed, notes, tell, count, erase }
}

test('each module can close an account twice with the same result', async t => {
  const { s, accountId, headers, handles, connect, removed, notes, tell, count } = await scene(t)
  await connect()
  s.rejected.add(BOT_TOKEN)
  const close = async () => {
    const closed: string[] = []
    for (const [i, handle] of handles.entries()) {
      if (!handle.erase?.close) continue
      await handle.erase.close(accountId, tell)
      closed.push(MODULES[i]!.name)
    }
    return closed
  }
  assert.deepEqual(await close(), ['identity', 'factory', 'channels'])
  const first = await count()
  s.platform.clock.advance(6000)
  assert.equal((await s.app.request('/api/channels', { headers })).status, 401)
  assert.deepEqual(removed(), [BOT_TOKEN])
  assert.equal(notes.length, 1)
  assert.match(notes[0]!, REVOKE)
  await close()
  assert.deepEqual(await count(), first)
  assert.deepEqual(removed(), [BOT_TOKEN])
  assert.equal(notes.length, 1)
})

for (const connected of [true, false]) test(`a second close with nothing to do makes no call outside, ${connected ? 'with a bot disconnected before' : 'without a bot'}`, async t => {
  const { s, handles, connect, receive, erase, notes } = await scene(t)
  await receive()
  if (connected) await connect()
  const store = (['put', 'open', 'remove', 'removeFolder'] as const).map(name => t.mock.method(s.platform.files, name))
  const stored = () => store.reduce((sum, { mock }) => sum + mock.callCount(), 0)
  const before = s.telegramCalls.length
  const asked = () => s.telegramCalls.slice(before).map(call => call.method)
  const closes: Array<{ module: string; telegram: string[]; files: number }> = []
  for (const [i, { erase: rules }] of handles.entries()) {
    const close = rules?.close
    if (!close) continue
    rules.close = async (...given) => {
      const [calls, files] = [asked().length, stored()]
      await close(...given)
      closes.push({ module: MODULES[i]!.name, telegram: asked().slice(calls), files: stored() - files })
    }
  }
  await erase()
  const first = [quiet('identity'), quiet('factory'), { ...quiet('channels'), telegram: connected ? ['deleteWebhook'] : [] }]
  assert.deepEqual(closes, [...first, quiet('identity'), quiet('factory'), quiet('channels')])
  assert.deepEqual(asked(), connected ? ['deleteWebhook'] : [])
  assert.ok(stored() > 0)
  assert.deepEqual(notes, [])
})

test('the bot of an erased account is disconnected and noted', async t => {
  const { s, headers, erase, removed, notes } = await scene(t)
  const reached = Promise.withResolvers<void>()
  const proceed = Promise.withResolvers<void>()
  s.telegramAnswer.next = async call => {
    if (call.method === 'setWebhook') {
      reached.resolve()
      await proceed.promise
    }
    return null
  }
  const request = Promise.resolve(s.app.request('/api/channels/telegram/bot', { method: 'POST', headers, body: JSON.stringify({ token: BOT_TOKEN }) }))
  try {
    await Promise.race([reached.promise, request.then(() => assert.fail('Expected a new address'))])
    await erase(async () => {
      assert.deepEqual(removed(), [])
      proceed.resolve()
      assert.equal((await request).status, 201)
      s.rejected.add(BOT_TOKEN)
    })
  } finally {
    proceed.resolve()
    await request
  }
  assert.deepEqual(removed(), [BOT_TOKEN])
  assert.equal(notes.length, 1)
  assert.match(notes[0]!, REVOKE)
})

test('a bot is disconnected before the rows go', async t => {
  const { s, accountId, connect, receive, erase, removed, notes } = await scene(t)
  await receive()
  const left: unknown[] = []
  s.telegramAnswer.next = async call => {
    if (call.method === 'deleteWebhook') {
      const { rows } = await s.platform.db.query('select count(*)::int as mails from channels_inbound where account_id = $1', [accountId])
      left.push(...rows)
    }
    return null
  }
  await erase(async () => {
    assert.deepEqual(removed(), [])
    await connect()
  })
  assert.deepEqual(left, [{ mails: 1 }])
  assert.deepEqual(removed(), [BOT_TOKEN])
  assert.equal(s.webhooks.size, 0)
  assert.deepEqual(notes, [])
})

test('a bot connected while raw mail is removed is disconnected by the next pass', async t => {
  const { s, platform, accountId, connect, receive, erase, removed, notes } = await scene(t)
  await receive()
  const { files } = platform
  const left: unknown[] = []
  platform.files = {
    ...files,
    async remove(key) {
      if (!left.length) {
        const { rows } = await s.platform.db.query('select count(*)::int as mails from channels_inbound where account_id = $1', [accountId])
        left.push(...rows)
        await connect()
        assert.equal(s.webhooks.size, 1)
      }
      await files.remove(key)
    },
  }
  await erase()
  assert.deepEqual(left, [{ mails: 0 }])
  assert.deepEqual(removed(), [BOT_TOKEN])
  assert.equal(s.webhooks.size, 0)
  assert.deepEqual(notes, [])
})

for (const same of [true, false]) test(`later passes give ${same ? 'one note for the same bot' : 'separate notes for two bots'}`, async t => {
  const { s, connect, erase, removed, notes } = await scene(t)
  await connect()
  s.rejected.add(BOT_TOKEN)
  const next = same ? BOT_TOKEN : OTHER_TOKEN
  let saved = false
  await erase(undefined, {
    async removeFolder(key) {
      await s.platform.files.removeFolder(key)
      if (saved) return
      saved = true
      s.rejected.delete(next)
      await connect(next)
      s.rejected.add(next)
    },
  })
  assert.ok(saved)
  assert.deepEqual(removed(), same ? [BOT_TOKEN] : [BOT_TOKEN, OTHER_TOKEN])
  assert.equal(notes.length, same ? 1 : 2)
  for (const note of notes) assert.match(note, REVOKE)
})

test('a close reports its bot and the erasure finishes', async t => {
  const { s, platform, connect, erase, removed, notes } = await scene(t)
  const { tx } = platform.db
  let failed = 0
  let saved = false
  await erase(async () => {
    await connect()
    platform.db.tx = async (work, limits) => {
      if (limits?.work !== 'changing a Telegram bot') return tx(work, limits)
      failed++
      throw new Error('The database step could not finish.')
    }
  }, {
    async removeFolder(key) {
      await s.platform.files.removeFolder(key)
      if (saved) return
      saved = true
      await connect()
    },
  })
  assert.ok(saved)
  assert.equal(failed, 1)
  assert.deepEqual(removed(), [])
  assert.equal(notes.length, 1)
  assert.match(notes[0]!, REVOKE)
})

test('an erasure finishes after the closes of its modules', async t => {
  const { platform, accountId, handles, connect, receive, erase, removed, notes } = await scene(t)
  await receive()
  const rules = handles[MODULES.findIndex(module => module.name === 'factory')]?.erase
  assert.ok(rules?.close)
  const { close } = rules
  let asked = 0
  rules.close = async (...given) => {
    if (++asked === 1) return close(...given)
    await connect()
    throw new Error(`No answer for ${ADDRESS}`)
  }
  await erase()
  assert.equal(asked, 2)
  assert.deepEqual(removed(), [BOT_TOKEN])
  assert.deepEqual(notes, [])
  const lines = platform.logs.filter(line => line['event'] === 'account.close_failed')
  assert.deepEqual(lines.map(line => line['module']), ['factory'])
  assert.ok(![ADDRESS, accountId].some(word => JSON.stringify(lines).includes(word)))
})

test('erasure ends before any deletion when a first close does not finish', async t => {
  const { s, handles, connect, receive, erase, removed, notes, count } = await scene(t)
  await receive()
  await connect()
  const rules = handles[MODULES.findIndex(module => module.name === 'identity')]?.erase
  assert.ok(rules?.close)
  rules.close = async () => {
    throw new Error('The first close stopped.')
  }
  const before = await count()
  assert.equal(before.rawMails, 1)
  const gone = [t.mock.method(s.platform.files, 'remove'), t.mock.method(s.platform.files, 'removeFolder')]
  await assert.rejects(erase(() => assert.fail('Nothing is stopped')), /The first close stopped/)
  assert.deepEqual(await count(), before)
  assert.deepEqual(gone.map(({ mock }) => mock.callCount()), [0, 0])
  assert.deepEqual(removed(), [])
  assert.deepEqual(notes, [])
})

test('a bot that is connected at the last pass is disconnected', async t => {
  const { s, connect, erase, removed, notes } = await scene(t)
  await connect()
  await erase(async () => void (await connect()))
  assert.deepEqual(removed(), [BOT_TOKEN, BOT_TOKEN])
  assert.equal(s.webhooks.size, 0)
  assert.deepEqual(notes, [])
})

test('a close waits for its lock within the shared time', async t => {
  const { s, platform, accountId, connect, erase, removed, notes } = await scene(t)
  await connect()
  let elapsed = 0
  t.mock.method(performance, 'now', () => elapsed)
  s.telegramAnswer.next = call => {
    if (call.method === 'deleteWebhook') elapsed += 9500
    return null
  }
  const { tx } = platform.db
  const kinds: unknown[] = []
  platform.db.tx = (work, limits) => tx(work, limits).catch((error: unknown) => {
    kinds.push(error instanceof DatabaseTimeout ? error.kind : error)
    throw error
  })
  const held = Promise.withResolvers<void>()
  const done = Promise.withResolvers<void>()
  let holding: Promise<void> | undefined
  try {
    await erase(async () => {
      await connect(OTHER_TOKEN)
      holding = s.platform.db.tx(async lock => {
        await lock.query('select pg_advisory_xact_lock(hashtext($1))', [`channels.telegram.account.${accountId}`])
        held.resolve()
        await done.promise
      })
      await Promise.race([held.promise, holding])
    })
  } finally {
    done.resolve()
    await holding
  }
  assert.deepEqual(kinds, ['query'])
  assert.deepEqual(removed(), [BOT_TOKEN])
  assert.equal(notes.length, 1)
  assert.match(notes[0]!, REVOKE)
})

for (const first of [true, false]) test(`the ${first ? 'first close follows the bot’s connection' : 'last close asks Telegram once for each bot'}`, async t => {
  const { s, connect, erase, removed } = await scene(t)
  let elapsed = 0
  t.mock.method(performance, 'now', () => elapsed)
  const timeouts = t.mock.method(AbortSignal, 'timeout')
  const limits: number[] = []
  const change = async () => {
    await connect()
    s.telegramAnswer.next = async call => {
      if (call.method !== 'deleteWebhook') return null
      limits.push(timeouts.mock.calls.at(-1)!.arguments[0])
      if (limits.length === 1) {
        elapsed += 3000
        await connect()
      }
      return null
    }
  }
  if (first) await change()
  await erase(async () => {
    if (first) assert.deepEqual(removed(), [BOT_TOKEN, BOT_TOKEN])
    else await change()
  })
  assert.deepEqual(removed(), first ? [BOT_TOKEN, BOT_TOKEN] : [BOT_TOKEN])
  assert.deepEqual(limits, first ? [10_000, 7000] : [10_000])
})

for (const spent of [6000, 10_000]) test(`all passes share one time limit (${spent / 1000})`, async t => {
  const { s, connect, erase, removed, notes } = await scene(t)
  await connect()
  let elapsed = 0
  t.mock.method(performance, 'now', () => elapsed)
  const timeouts = t.mock.method(AbortSignal, 'timeout')
  const limits: number[] = []
  s.telegramAnswer.next = call => {
    if (call.method === 'deleteWebhook') {
      limits.push(timeouts.mock.calls.at(-1)!.arguments[0])
      elapsed += spent
    }
    return null
  }
  let saved = false
  await erase(undefined, {
    async removeFolder(key) {
      await s.platform.files.removeFolder(key)
      if (saved) return
      saved = true
      await connect(OTHER_TOKEN)
    },
  })
  assert.ok(saved)
  if (spent < 10_000) {
    assert.deepEqual(removed(), [BOT_TOKEN, OTHER_TOKEN])
    assert.deepEqual(limits, [10_000, 10_000 - spent])
    assert.deepEqual(notes, [])
  } else {
    assert.deepEqual(removed(), [BOT_TOKEN])
    assert.deepEqual(limits, [10_000])
    assert.equal(notes.length, 1)
    assert.match(notes[0]!, REVOKE)
  }
})
