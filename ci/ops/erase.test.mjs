import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { run as backup } from './backup.mjs'
import { world } from './data/fixtures/world.mjs'
import { run } from './erase.mjs'

const ID = 'acct_01KD0000000000000000000001'
const OTHER = 'acct_01KD0000000000000000000002'
const ADDRESS = 'an@example.com'
const FOUND = { rows: { identity_accounts: 1, runs_events: 40 }, rawMails: 2 }
const HOUR = 3_600_000

function setup(t) {
  const w = world()
  t.after(w.cleanup)
  const says = (mode, answer) => w.put(`ssh-erase-${mode}.txt`, `{"level":"warn"}\nerase ${JSON.stringify(answer)}\n`)
  const dumped = hours => `legan-${ago(hours).slice(0, 19).replaceAll(/[-:]/g, '')}Z.dump`
  const restores = hours => w.put('ssh-rehearsal-open.txt', `rehearsal open ${dumped(hours)}\n`)
  restores(2)
  w.put('ssh-rehearsal-close.txt', 'rehearsal closed\n')
  says('count', { outcome: 'counted', ...FOUND })
  says('rehearse', { outcome: 'erased', ...FOUND })
  says('confirm', { outcome: 'confirmed', ...FOUND })
  says('erase', { outcome: 'erased', ...FOUND })
  says('again', { outcome: 'erased', rows: {}, rawMails: 0 })
  const list = join(w.out, 'erased.json')
  return {
    w, says, restores,
    asked: () => (existsSync(join(w.dir, 'railway/calls.jsonl')) ? w.calls() : []).filter(call => call[0] === 'erase').map(call => call[1]),
    listed: () => JSON.parse(readFileSync(list, 'utf8')).accounts,
    keep(accounts) {
      mkdirSync(w.out, { recursive: true })
      writeFileSync(list, JSON.stringify({ version: 1, accounts }))
    },
    mode: () => statSync(list).mode & 0o777,
  }
}
const tomorrow = () => new Date(Date.now() + 24 * HOUR).toISOString().slice(0, 10)
const ago = hours => new Date(Date.now() - hours * HOUR).toISOString()

test('without a flag it only counts', async t => {
  const { w, asked } = setup(t)
  assert.equal(await run([ID], w.io), 0)
  assert.deepEqual(asked(), [`count ${ID}`])
  assert.match(w.text(), /found +runs_events +40 rows/)
  assert.match(w.lines.at(-1), /has 41 rows in 2 tables\. Nothing was changed\.$/)
})

test('it erases only after a rehearsal in the last 24 hours and with the address of the account', async t => {
  const { w, says, asked, listed, mode } = setup(t)
  assert.equal(await run([ID, '--confirm', ADDRESS], w.io), 2)
  assert.match(w.lines.at(-1), /^Rehearse it first/)
  assert.deepEqual(asked(), [])

  assert.equal(await run([ID, '--rehearse'], w.io), 0)
  assert.match(w.lines.at(-1), /^rehearsal ok: 41 rows/)
  assert.deepEqual(w.calls().filter(call => call[0] === 'script-args').map(call => call[1]), ['open', 'close'])

  says('confirm', { outcome: 'wrong_address' })
  assert.equal(await run([ID, '--confirm', 'someone@example.com'], w.io), 2)
  assert.match(w.lines.at(-1), /^Refused: /)
  assert.equal(listed()[ID].startedAt, undefined)

  says('confirm', { outcome: 'confirmed' })
  assert.equal(await run([ID, '--confirm', ' An@Example.com '], w.io), 0)
  const hash = createHash('sha256').update(ADDRESS).digest('hex')
  assert.deepEqual(asked().slice(-2), [`confirm ${ID} ${hash}`, `erase ${ID} ${hash}`])
  assert.ok(w.lines.at(-1).endsWith(`On ${tomorrow()}, run node ci/ops.mjs erase --again: it must find 0 rows.`))
  assert.ok(listed()[ID].erasedAt)
  assert.equal(mode(), 0o600)
  assert.doesNotMatch(`${w.text()}${JSON.stringify(listed())}`, /example\.com/i)
})

test('an old rehearsal does not count', async t => {
  const { w, keep, asked } = setup(t)
  keep({ [ID]: { rehearsedAt: ago(25) } })
  assert.equal(await run([ID, '--confirm', ADDRESS], w.io), 2)
  assert.deepEqual(asked(), [])
})

test('a rehearsal on a dump without the account asks for a fresh copy and does not count', async t => {
  const { w, says } = setup(t)
  says('rehearse', { outcome: 'no_account' })
  assert.equal(await run([ID, '--rehearse'], w.io), 1)
  assert.match(w.lines.at(-1), /^legan-\d{8}T\d{6}Z\.dump does not hold acct_\w+\. Take a fresh copy first: node ci\/ops\.mjs backup db$/)
  assert.equal(existsSync(join(w.out, 'erased.json')), false)
})

test('a failed rehearsal drops the scratch database and does not count', async t => {
  const { w, says } = setup(t)
  says('rehearse', { outcome: 'failed', message: 'Table later_things has no account_id column' })
  assert.equal(await run([ID, '--rehearse'], w.io), 1)
  assert.match(w.text(), /failed +rehearse +Table later_things has no account_id column/)
  assert.deepEqual(w.calls().at(-1), ['script-args', 'close'])
  assert.equal(existsSync(join(w.out, 'erased.json')), false)
})

test('an erase that stopped half way goes on without asking for the address again', async t => {
  const { w, says, asked, listed } = setup(t)
  await run([ID, '--rehearse'], w.io)
  says('erase', { outcome: 'failed', message: 'connection lost' })
  assert.equal(await run([ID, '--confirm', ADDRESS], w.io), 1)
  assert.match(w.lines.at(-1), /may be half erased\. Run the same command again/)
  assert.equal(listed()[ID].erasedAt, undefined)
  assert.equal(await run([ID, '--confirm', ADDRESS], w.io), 0)
  assert.equal(asked().at(-1), `again ${ID}`)
  assert.ok(listed()[ID].erasedAt)
})

test('after a restore it erases every listed account again, not one that was only rehearsed', async t => {
  const { w, says, keep, asked, listed } = setup(t)
  const erasedAt = ago(100)
  keep({ [ID]: { rehearsedAt: ago(101), startedAt: ago(100), erasedAt }, [OTHER]: { rehearsedAt: ago(1) } })
  says('again', { outcome: 'erased', ...FOUND })
  assert.equal(await run(['--again'], w.io), 0)
  assert.deepEqual(asked(), [`again ${ID}`])
  assert.equal(w.lines.at(-1), `1 erased account checked, 41 rows found and deleted. On ${tomorrow()}, run node ci/ops.mjs erase --again: it must find 0 rows.`)
  assert.ok(Date.now() - Date.parse(listed()[ID].erasedAt) < HOUR, 'the 30 days start again, because copies made since hold the account')
  keep({ [ID]: { startedAt: erasedAt, erasedAt } })
  says('again', { outcome: 'erased', rows: {}, rawMails: 0 })
  assert.equal(await run(['--again'], w.io), 0)
  assert.equal(listed()[ID].erasedAt, erasedAt)
  assert.equal(w.lines.at(-1), '1 erased account checked, 0 rows found and deleted.')
})

test('the list forgets an account once no copy can bring it back, but never one that is half erased', async t => {
  const { w, keep, listed } = setup(t)
  const [old, fresh] = [ago(31 * 24), ago(29 * 24)]
  keep({ [ID]: { startedAt: old, erasedAt: old }, [OTHER]: { startedAt: old, erasedAt: fresh }, half: { startedAt: old } })
  assert.equal(await backup(['db'], w.io), 0)
  assert.deepEqual(Object.keys(listed()), [OTHER, 'half'])
})

test('it refuses what is not an account id, and two flags at once', async t => {
  const { w, asked } = setup(t)
  for (const args of [['an@example.com'], ['acct_1; rm -rf /'], [], [ID, '--rehearse', '--confirm', ADDRESS], [ID, '--again']]) assert.equal(await run(args, w.io), 2)
  assert.deepEqual(asked(), [])
})

test('erasing again without a list fails and names the file it looked for', async t => {
  const { w, asked } = setup(t)
  assert.equal(await run(['--again'], w.io), 1)
  assert.ok(w.lines.at(-1).includes(join(w.out, 'erased.json')))
  assert.deepEqual(asked(), [])
})

test('an erase that the server refuses at the last step has not begun, so the next one asks for the address', async t => {
  for (const outcome of ['wrong_address', 'no_account']) {
    const { w, says, asked, listed } = setup(t)
    await run([ID, '--rehearse'], w.io)
    says('erase', { outcome })
    assert.equal(await run([ID, '--confirm', ADDRESS], w.io), outcome === 'wrong_address' ? 2 : 1)
    assert.match(w.lines.at(-1), outcome === 'wrong_address' ? /Nothing was erased\.$/ : /^Nothing in the live database/)
    assert.equal(listed()[ID].startedAt, undefined)
    says('confirm', { outcome: 'wrong_address' })
    assert.equal(await run([ID, '--confirm', 'someone@example.com'], w.io), 2)
    assert.match(asked().at(-1), /^confirm /)
  }
})

test('a rehearsal on a dump older than 24 hours is refused before anything runs in it', async t => {
  const { w, restores, asked } = setup(t)
  restores(25)
  assert.equal(await run([ID, '--rehearse'], w.io), 1)
  assert.match(w.lines.at(-1), /is older than 24 hours\. Take a fresh copy first: node ci\/ops\.mjs backup db$/)
  assert.deepEqual(asked(), [])
  assert.deepEqual(w.calls().at(-1), ['script-args', 'close'])
  assert.equal(existsSync(join(w.out, 'erased.json')), false)
})

test('what the server could not do reaches the output, also when the erase fails after it', async t => {
  const { w } = setup(t)
  await run([ID, '--rehearse'], w.io)
  const note = 'Telegram was not told to forget the bot.'
  for (const [answer, code] of [[{ outcome: 'failed', message: 'connection lost' }, 1], [{ outcome: 'erased', ...FOUND }, 0]]) {
    for (const mode of ['erase', 'again']) w.put(`ssh-erase-${mode}.txt`, `erase-note ${JSON.stringify(note)}\nerase ${JSON.stringify(answer)}\n`)
    assert.equal(await run([ID, '--confirm', ADDRESS], w.io), code)
    assert.match(w.lines.join('\n'), /not done +.*Telegram was not told to forget the bot\./)
    w.lines.length = 0
  }
})
