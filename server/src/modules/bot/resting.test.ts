import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Hono } from 'hono'
import type { BotFound } from '../../../../shared/index.ts'
import type { AccountId, Env, Platform, Queryable } from '../../platform/index.ts'
import { createShown, type Shown } from './documentIds.ts'
import { shownEntries, type Entry } from './entries.ts'
import { exportRoute } from './exporting.ts'
import { partAround, searchRoute } from './searching.ts'

const AT = new Date('2026-12-16T10:00:00.000Z')
const ACCOUNT = 'account' as AccountId
const MESSAGE = 'ngân sách quý '.repeat(1_400)
const MESSAGES = 200
const MOST_IN_ONE_GO = 200_000

const row = (n: number, text: string) => ({
  id: `ent_${n}`, seq: String(n), kind: 'message', subkind: null, author: 'legan', origin: 'legan', channel: 'telegram', item_id: null, text, content: { files: [] },
  reason: null, held_back: null, belongs_to: null, version: 1, expires_at: null, answer: null, answered_at: null, at: AT, changed_at: AT,
})

const account = async () => ACCOUNT

function conversations(shown: Shown = async () => text => text) {
  const rows = Array.from({ length: MESSAGES }, (_, n) => row(n + 1, `${MESSAGE}${n + 1}`))
  const query = async (sql: string) => ({ rows: sql.includes('from bot_entries') ? rows : [] })
  const db = { query } as unknown as Platform['db']
  const app = new Hono<Env>()
  const platform = { db, clock: { now: () => AT }, log: { warn: () => {} } } as unknown as Platform
  searchRoute(app, db, account as Parameters<typeof searchRoute>[2], shown)
  exportRoute(app, platform, account as Parameters<typeof exportRoute>[2], async () => ({ zone: 'UTC', isAsked: false }), shown)
  const search = async (words: string) => (await (await app.request('/bot/search', { method: 'POST', body: JSON.stringify({ words }) })).json()) as BotFound
  const save = async () => (await app.request('/bot/export')).text()
  return { search, save }
}

function eachTurn() {
  let done = 0
  let most = 0
  let isOver = false
  const next = () => {
    done = 0
    if (!isOver) setImmediate(next)
  }
  setImmediate(next)
  return {
    shown: (async () => text => {
      done += text.length
      most = Math.max(most, done)
      return text
    }) as Shown,
    end() {
      isOver = true
      return most
    },
  }
}

const requests = {
  'a search that finds nothing': (c: ReturnType<typeof conversations>) => c.search('khong co gi'),
  'a search that finds every message': (c: ReturnType<typeof conversations>) => c.search('ngan sach'),
  'an export': (c: ReturnType<typeof conversations>) => c.save(),
}

for (const [name, long] of Object.entries(requests)) {
  test(`${name} in a long conversation works in steps of at most ${MOST_IN_ONE_GO.toLocaleString('en-US')} characters`, async () => {
    const turns = eachTurn()
    await long(conversations(turns.shown))
    const most = turns.end()
    assert.ok(most > 0 && most <= MOST_IN_ONE_GO, `${most}`)
  })
}

test('the export of a long conversation has each message once, in order', async () => {
  const saved = await conversations().save()
  const blocks = Array.from({ length: MESSAGES }, (_, n) => `\n[10:00] Legan (Telegram)\n  ${MESSAGE}${n + 1}\n`)
  assert.ok(saved.endsWith(`\n==== Wednesday, 16 December 2026 ====\n${blocks.join('')}\n==== End: ${MESSAGES} messages ====\n`))
})

test('a page of long answers is made in steps and keeps their order', async () => {
  const turns = eachTurn()
  const entries = Array.from({ length: 50 }, (_, n) => ({ id: `ent_${n}`, author: 'legan', text: `${MESSAGE}${n}` }) as Entry)
  assert.deepEqual(await shownEntries(turns.shown, ACCOUNT, entries), entries)
  assert.ok(turns.end() <= MOST_IN_ONE_GO)
})

test('documents named in long texts are found in steps, and in one step inside a transaction', async () => {
  const texts = Array.from({ length: 50 }, (_, n) => `${MESSAGE}${n}`)
  const shown = createShown({} as Queryable, {} as never, {} as never)
  const turnsIn = async (tx?: Queryable) => {
    let turns = 0
    let isOver = false
    const next = () => {
      turns++
      if (!isOver) setImmediate(next)
    }
    setImmediate(next)
    await shown(ACCOUNT, texts, tx)
    isOver = true
    return turns
  }
  assert.ok((await turnsIn()) >= 4)
  assert.equal(await turnsIn({} as Queryable), 0)
})

test('the part around a hit is the same for letters of every kind', () => {
  const text = `${'İ ß ﬁ 👩‍🔬 Đ ệ e\u0323\u0302 '.repeat(40)}hợp đồng ${'Ω ǅ \u0301 x '.repeat(60)}`
  const part = partAround(text, ['hop', 'dong'])
  assert.ok(part.includes('hợp đồng') && part.startsWith('…') && part.endsWith('…'))
  assert.equal([...part].length, 322)
})
