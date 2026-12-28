import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, test, type TestContext } from 'node:test'
import { createOutbox, newId, type AccountId, type Tx } from '../../platform/index.ts'
import type { Channels } from './channel.ts'
import { clearInbound, createSent, removeRawFile } from './forget.ts'
import { RAW_FILE_TOPIC, RAW_MAIL_FOLDER, type RawFile } from './store.ts'
import { untilWaiting } from './testing/holding.ts'
import { fixture, sendEmail, setup, type Setup } from './testing/support.ts'

type Unsent = { key: string; channel: string }
type Forget = (tx: Tx, accountId: AccountId, keys: readonly string[] | 'all', unsent: readonly Unsent[]) => Promise<void>
type Row = { id: string; account: AccountId | null; channel?: string; status?: string; kind?: string; file?: string | null; more?: Record<string, unknown> }

const NO_CHANNELS: Channels = { all: () => [], of: () => assert.fail('no channel is asked') }
const fileOf = (name: string) => `${RAW_MAIL_FOLDER}/${name}.eml`
const forgetOf = (s: Setup): Forget => createSent(s.platform, NO_CHANNELS).forget

const TOGETHER = '(id = any($2) or album in (select album from channels_inbound where account_id = $1 and id = any($2) and album is not null))'
const ONE_MESSAGE = "(id = any($2) or album in (select album from channels_inbound where account_id = $1 and id = any($2) and album is not null and kind is distinct from 'step'))"

const oneByOne = (s: Setup): Forget => async (tx, accountId, keys, unsent) => {
  const now = s.platform.clock.now()
  const which = keys === 'all' ? null : keys
  await tx.query(`select 1 from channels_inbound where account_id = $1 and ($2::text[] is null or ${TOGETHER}) order by seq for update`, [accountId, which])
  const { rows } = await tx.query<{ id: string; raw_file_key: string | null }>(
    `update channels_inbound set waits_for = null, step = null, claim_token = null,
       status = case when status = 'accepted' then 'processed' else status end, processed_at = case when status = 'accepted' then $3 else processed_at end
     where account_id = $1 and status <> 'held' and (text_deleted_at is null or waits_for is not null)
       and ($2::text[] is null or ${ONE_MESSAGE})
     returning id, raw_file_key`,
    [accountId, which, now],
  )
  for (const row of rows) await clearInbound(tx, s.platform.outbox, row, now)
  await tx.query(
    `update channels_sends set payload = '{}', text_deleted_at = $3 where account_id = $1 and text_deleted_at is null and ($2::text[] is null or key = any($2) or said = any($2) or (said is null and (regexp_replace(key, ':[0-9]+$', '') = any($2) or regexp_replace(key, ':[0-9]+:[0-9]+$', '') = any($2))))`,
    [accountId, which, now],
  )
  await tx.query(
    `insert into channels_sends (key, account_id, channel, status, payload, created_at, recorded, said, text_deleted_at)
     select key, $1, channel, 'sending', '{}', $4, true, key, $4 from unnest($2::text[], $3::text[]) as gone(key, channel) on conflict (key) do nothing`,
    [accountId, unsent.map(message => message.key), unsent.map(message => message.channel), now],
  )
}

async function store(s: Setup, rows: readonly Row[]): Promise<void> {
  const now = s.platform.clock.now()
  await s.platform.db.query(
    `insert into channels_inbound (id, channel, source_id, account_id, status, reason, kind, payload, received_at, recorded, raw_file_key, run_id, joined_to, waits_for, step, claim_token, sender, fingerprint, album, outcome, text_deleted_at)
     select id, channel, id, account, status, case status when 'held' then 'unknown_sender' end, kind, coalesce(more->'payload', '{"text": "Words"}'), $2, true, file, more->>'run', more->>'joined', more->>'waits', more->>'step', more->>'claim', 'someone', id, more->>'album', more->'outcome', (more->>'deleted')::timestamptz
     from rows from (jsonb_to_recordset($1) as (id text, account text, channel text, status text, kind text, file text, more jsonb)) with ordinality as row(id, account, channel, status, kind, file, more, place) order by place`,
    [JSON.stringify(rows.map(({ id, account, channel = 'email', status = 'processed', kind = 'new', file = null, more = {} }) => ({ id, account, channel, status, kind, file, more }))), now],
  )
  for (const key of new Set(rows.flatMap(row => row.file ?? []))) await s.platform.files.put(key, new TextEncoder().encode(key))
}

const filesOf = (s: Setup): string[] => {
  try {
    return readdirSync(join(s.platform.config.filesDir, RAW_MAIL_FOLDER)).map(name => `${RAW_MAIL_FOLDER}/${name}`).toSorted()
  } catch {
    return []
  }
}
const namedIn = async (s: Setup): Promise<string[]> =>
  (await s.platform.db.query<{ key: string }>('select distinct raw_file_key as key from channels_inbound where raw_file_key is not null')).rows.map(row => row.key).toSorted()

function watched(t: TestContext, s: Setup): string[] {
  const { files } = s.platform
  const { remove } = files
  const gone: string[] = []
  const stillNamed: string[] = []
  t.after(() => assert.deepEqual(stillNamed, [], 'a file that a message names is not removed'))
  t.mock.method(files, 'remove', async (key: string) => {
    if ((await namedIn(s)).includes(key)) stillNamed.push(key)
    if (filesOf(s).includes(key)) gone.push(key)
    await remove(key)
  })
  return gone
}

const held = new Set<() => void>()
const letAllGo = () => {
  for (const letGo of held) letGo()
}
afterEach(letAllGo)

async function opened(s: Setup, act: (tx: Tx) => Promise<unknown>): Promise<() => Promise<void>> {
  const end = Promise.withResolvers<void>()
  const acted = Promise.withResolvers<void>()
  const done = s.platform.db.tx(async tx => {
    await act(tx)
    acted.resolve()
    await end.promise
  })
  held.add(end.resolve)
  void done.catch(() => {}).finally(() => held.delete(end.resolve))
  await Promise.race([acted.promise, done]).catch((error: unknown) => {
    letAllGo()
    throw error
  })
  return () => {
    end.resolve()
    return done
  }
}

function conversation(mine: AccountId, theirs: AccountId): Row[] {
  let last = 813
  const pick = (below: number) => {
    last = (last * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((last / 2_147_483_648) * below)
  }
  return Array.from({ length: 240 }).map((_row, i): Row => {
    const mail = pick(3) > 0
    const account = i % 7 === 0 ? theirs : i % 31 === 0 ? null : mine
    const status = account === null || pick(12) === 0 ? 'held' : pick(6) === 0 ? 'accepted' : 'processed'
    const deleted = pick(10) === 0
    return {
      id: `inb_${i}`,
      account,
      channel: mail ? 'email' : 'telegram',
      status,
      kind: pick(5) ? 'new' : 'step',
      file: mail && !deleted && pick(8) ? fileOf(`f${pick(90)}`) : null,
      more: {
        payload: deleted ? {} : pick(6) ? { text: `Words ${i}`, chatId: 5, sentAt: i } : { bare: true, text: `Words ${i}` },
        ...(pick(4) === 0 && { run: `run_${pick(30)}` }),
        ...(i > 5 && pick(4) === 0 && { joined: `inb_${i - 1 - pick(5)}` }),
        ...(pick(8) === 0 && { waits: `ISS-${pick(9)}` }),
        ...(pick(8) === 0 && { step: `step_${i}`, claim: 'mine' }),
        ...(account && pick(5) === 0 && { album: `album_${account === mine ? 'm' : 't'}_${pick(8)}` }),
        ...(pick(3) === 0 && { outcome: { notes: ['a'], why: 'b', quiet: true, stopped: 'inb_1' } }),
        ...(deleted && { deleted: '2026-12-01T00:00:00Z' }),
      },
    }
  })
}

for (const [what, keys] of [
  ['the whole conversation', 'all'],
  ['chosen messages', Array.from({ length: 80 }, (_, i) => `inb_${3 * i}`)],
  ['one message', ['inb_10']],
] as const) {
  test(`${what}: clearing messages together leaves what clearing them one by one leaves, with every mark, reply and file`, async t => {
    const mine = newId('acct')
    const theirs = newId('acct')
    const rows = conversation(mine, theirs)
    const left = async (forget: (s: Setup) => Forget) => {
      const s = await setup(t)
      const { db, clock, outbox } = s.platform
      await store(s, rows)
      await db.query(
        `insert into channels_sends (key, account_id, work_item_id, channel, status, payload, created_at, said)
         select key, case i % 5 when 0 then $1 else $2 end, 'ISS-1', 'telegram', 'sent', '{"text": "Words"}', $3, case i % 3 when 0 then 'inb_' || i end
         from generate_series(0, 239) i cross join lateral (values ('inb_' || i), ('inb_' || i || ':0'), ('inb_' || i || ':1:2'), ('reply:' || i)) as one(key)`,
        [theirs, mine, clock.now()],
      )
      assert.deepEqual(filesOf(s), await namedIn(s))
      const before = filesOf(s).length
      await db.tx(tx => forget(s)(tx, mine, keys, [{ key: 'inb_10', channel: 'telegram' }, { key: 'unsent:1', channel: 'email' }]))
      const asked = await outbox.waiting<RawFile>([RAW_FILE_TOPIC])
      await outbox.drain()
      const { rows: tables } = await db.query<{ name: string }>("select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' and starts_with(table_name, 'channels_') order by 1")
      assert.ok(tables.length > 10)
      const stored: Record<string, string[]> = {}
      for (const { name } of tables) stored[name] = (await db.query<{ row: string }>(`select to_jsonb(x)::text as row from ${name} x order by 1`)).rows.map(({ row }) => row)
      const files = filesOf(s)
      assert.deepEqual(files, await namedIn(s), 'the files that stay are those a message names')
      return { stored, files, removed: before - files.length, asked: asked.map(({ key }) => key) }
    }
    const old = await left(oneByOne)
    const now = await left(forgetOf)
    assert.deepEqual([now.stored, now.files], [old.stored, old.files])
    assert.ok(old.stored['channels_inbound']?.some(row => row.includes('Words')) && old.stored['channels_asked']?.length)
    assert.ok(old.asked.every(key => now.asked.includes(key)))
    assert.equal(new Set(now.asked).size, now.asked.length, 'each file is asked for once')
    if (keys !== 'all') return
    assert.ok(old.removed > 20 && old.files.length > 5, `${old.removed} files went and ${old.files.length} stayed`)
  })
}

test('clearing many messages takes as many statements as clearing a few', async t => {
  const s = await setup(t)
  const statements = async (count: number) => {
    const account = newId('acct')
    await store(s, Array.from({ length: count }, (_, i) => ({ id: `${account}_${i}`, account, file: fileOf(`${account}-${i}`) })))
    let asked = 0
    await s.platform.db.tx(tx => forgetOf(s)({
      ...tx,
      query: (sql, params) => {
        asked++
        return tx.query(sql, params)
      },
    }, account, 'all', []))
    return asked
  }
  assert.equal(await statements(60), await statements(3))
  await s.platform.outbox.drain()
  assert.deepEqual(filesOf(s), [])
})

const FILE = fileOf('shared')
const together = async (t: TestContext) => {
  const s = await setup(t)
  const [mine, theirs] = [newId('acct'), newId('acct')]
  await store(s, [{ id: 'inb_mine', account: mine, file: FILE }, { id: 'inb_theirs', account: theirs, file: FILE }])
  const gone = watched(t, s)
  const forget = (account: AccountId) => (tx: Tx) => forgetOf(s)(tx, account, 'all', [])
  const sweep = async (tx: Tx) => {
    const { rows } = await tx.query<{ id: string; raw_file_key: string | null }>("select id, raw_file_key from channels_inbound where id = 'inb_theirs' for update")
    assert.ok(rows[0])
    await clearInbound(tx, s.platform.outbox, rows[0], s.platform.clock.now(), { mark: true })
  }
  return { s, mine, theirs, gone, forget, sweep, drain: () => s.platform.outbox.drain() }
}

for (const last of ['first', 'second'] as const) {
  for (const between of [true, false]) {
    test(`two deletions that name one file are open at once, the ${last} ends last${between ? ', and files are removed in between' : ''}: the file goes once`, async t => {
      const c = await together(t)
      const first = await opened(c.s, c.forget(c.mine))
      const second = await opened(c.s, c.forget(c.theirs))
      const order = last === 'first' ? [second, first] : [first, second]
      await order[0]?.()
      if (between) {
        await c.drain()
        assert.deepEqual([filesOf(c.s), c.gone], [[FILE], []], 'a message still names it')
      }
      await order[1]?.()
      await c.drain()
      assert.deepEqual([filesOf(c.s), c.gone], [[], [FILE]])
    })
  }
}

for (const looked of ['sweep', 'deletion'] as const) {
  for (const last of ['sweep', 'deletion'] as const) {
    test(`a deletion and the hourly pass name one file and are open at once: the ${looked} looks first, the ${last} ends last, and the file goes once`, async t => {
      const c = await together(t)
      const acts = { sweep: c.sweep, deletion: c.forget(c.mine) }
      const other = looked === 'sweep' ? 'deletion' : 'sweep'
      const ends = { [looked]: await opened(c.s, acts[looked]), [other]: await opened(c.s, acts[other]) }
      await ends[last === 'sweep' ? 'deletion' : 'sweep']?.()
      const removing = c.drain()
      if (last === 'sweep') await untilWaiting(c.s.platform, 1)
      else await removing
      assert.deepEqual([filesOf(c.s), c.gone], [[FILE], []], 'a message still names it')
      await ends[last]?.()
      await removing
      await c.drain()
      assert.deepEqual([filesOf(c.s), c.gone], [[], [FILE]])
    })
  }
}

test('a file that a message of another account names stays, and goes when that one is deleted', async t => {
  const c = await together(t)
  await c.s.platform.db.tx(c.forget(c.mine))
  await c.drain()
  assert.deepEqual([filesOf(c.s), c.gone], [[FILE], []])
  await c.s.platform.db.tx(c.forget(c.theirs))
  await c.drain()
  assert.deepEqual([filesOf(c.s), c.gone], [[], [FILE]])
})

for (const arrives of ['before the deletion ends', 'while its file is about to be removed'] as const) {
  test(`a new mail with the file of a deleted one arrives ${arrives}: its file is there`, async t => {
    const s = await setup(t)
    const { db, files, outbox } = s.platform
    const mail = fixture('1-new-request.eml')
    assert.equal((await sendEmail(s, mail)).status, 202)
    const [key = ''] = filesOf(s)
    const mine = newId('acct')
    await db.query("update channels_inbound set source_id = 'an earlier one', account_id = $1, status = 'processed', reason = null", [mine])
    const deletion = await opened(s, tx => forgetOf(s)(tx, mine, 'all', []))
    if (arrives === 'before the deletion ends') {
      assert.equal((await sendEmail(s, mail)).status, 202)
      await deletion()
      await outbox.drain()
    } else {
      const { put } = files
      const written = Promise.withResolvers<void>()
      const goOn = Promise.withResolvers<void>()
      t.mock.method(files, 'put', async (...args: Parameters<typeof put>) => {
        await put(...args)
        written.resolve()
        await goOn.promise
      })
      held.add(goOn.resolve)
      const arriving = sendEmail(s, mail)
      await Promise.race([written.promise, arriving])
      await deletion()
      const removing = outbox.drain()
      await untilWaiting(s.platform, 1)
      goOn.resolve()
      assert.equal((await arriving).status, 202)
      await removing
    }
    await outbox.drain()
    assert.deepEqual([filesOf(s), await namedIn(s)], [[key], [key]])
  })
}

test('a file that is asked for twice goes once, and the other files stay', async t => {
  const c = await together(t)
  const other = fileOf('other')
  await store(c.s, [{ id: 'inb_other', account: newId('acct'), file: other }])
  await c.s.platform.db.tx(c.forget(c.mine))
  await c.s.platform.db.tx(c.forget(c.theirs))
  assert.equal((await c.s.platform.outbox.waiting([RAW_FILE_TOPIC])).length, 2)
  await c.drain()
  assert.equal(await removeRawFile(c.s.platform, { key: FILE }), true)
  assert.deepEqual([filesOf(c.s), c.gone], [[other], [FILE]])
})

test('when the server stops after the deletion, the next one removes the files', async t => {
  const s = await setup(t)
  const mine = newId('acct')
  const { db, clock, log } = s.platform
  await store(s, ['a', 'b', 'c'].map(name => ({ id: `inb_${name}`, account: mine, file: fileOf(name) })))
  await db.tx(tx => forgetOf(s)(tx, mine, 'all', []))
  assert.equal(filesOf(s).length, 3)
  const next = createOutbox({ db, clock, log })
  next.on<RawFile>(RAW_FILE_TOPIC, async message => void (await removeRawFile(s.platform, message.payload)))
  await next.drain()
  assert.deepEqual(filesOf(s), [])
})
