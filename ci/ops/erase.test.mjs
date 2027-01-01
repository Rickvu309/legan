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

test('emptied rows are listed by table in every report and restart retention after a restore', async t => {
  const { w, says, keep, listed } = setup(t)
  const emptied = { identity_invitations: 2 }
  for (const mode of ['count', 'rehearse', 'erase', 'again']) {
    says(mode, { outcome: mode === 'count' ? 'counted' : 'erased', rows: {}, rawMails: 0, emptied })
  }
  assert.equal(await run([ID], w.io), 0)
  assert.match(w.text(), /identity_invitations +2 rows to empty/)
  for (const args of [[ID], [ID, '--rehearse'], [ID, '--confirm', ADDRESS], ['--again']]) {
    const old = ago(100)
    if (args[0] === '--again') keep({ [ID]: { startedAt: old, erasedAt: old } })
    assert.equal(await run([...args, '--json'], w.io), 0)
    const answer = JSON.parse(w.lines.at(-1))
    assert.deepEqual(answer.emptied, emptied)
    assert.match(answer.result, /2 (more rows|rows emptied)/)
    if (args[0] === '--again') {
      assert.match(answer.result, /0 rows found and deleted/)
      assert.match(answer.result, /On .*run node/)
      assert.notEqual(listed()[ID].erasedAt, old)
    }
  }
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

test('rows that stay and are emptied have a number of their own', async t => {
  const { w, says } = setup(t)
  const answer = { ...FOUND, emptied: { bot_entries: 3 } }
  says('count', { outcome: 'counted', ...answer })
  assert.equal(await run([ID], w.io), 0)
  assert.match(w.text(), /found +bot_entries +3 rows to empty/)
  assert.match(w.lines.at(-1), /has 41 rows in 2 tables\. 3 more rows name it and would stay\. Nothing was changed\.$/)
  says('rehearse', { outcome: 'erased', ...answer })
  assert.equal(await run([ID, '--rehearse'], w.io), 0)
  assert.match(w.lines.at(-1), /every other account kept its rows\. 3 more rows stay and no longer name it\. The live account was not touched\.$/)
  says('erase', { outcome: 'erased', ...answer })
  assert.equal(await run([ID, '--confirm', ADDRESS], w.io), 0)
  assert.match(w.lines.at(-1), /is erased: 41 rows and 2 raw mail files\. 3 more rows stay and no longer name it\. On /)
})

test('after a restore a row that was only emptied counts as found', async t => {
  const { w, says, keep, listed } = setup(t)
  const erasedAt = ago(100)
  keep({ [ID]: { startedAt: erasedAt, erasedAt } })
  says('again', { outcome: 'erased', rows: {}, rawMails: 0, emptied: { bot_entries: 3 } })
  assert.equal(await run(['--again'], w.io), 0)
  assert.equal(w.lines.at(-1), `1 erased account checked, 0 rows found and deleted, 3 rows emptied. On ${tomorrow()}, run node ci/ops.mjs erase --again: it must find 0 rows.`)
  assert.ok(Date.now() - Date.parse(listed()[ID].erasedAt) < HOUR, 'the 30 days start again, because copies made since hold the id')
})

test('the list forgets an account once no copy can bring it back, but never one that is half erased', async t => {
  const [old, fresh] = [ago(25.1 * 24), ago(24.9 * 24)]
  const after = async (volume, here) => {
    const { w, keep, listed } = setup(t)
    keep({ [ID]: { startedAt: old, erasedAt: old }, [OTHER]: { startedAt: old, erasedAt: fresh }, half: { startedAt: old }, tried: { rehearsedAt: old }, tries: { rehearsedAt: fresh } })
    if (here) writeFileSync(join(w.out, here), 'dump')
    w.put('ssh-backup.txt', `${volume}\npg_dump: error\n`)
    await backup(['db'], w.io)
    const left = Object.keys(listed())
    assert.deepEqual(left.filter(id => id !== ID && id !== 'tried'), [OTHER, 'half', 'tries'])
    return left.filter(id => id === ID || id === 'tried')
  }
  const dump = hours => `legan-${ago(hours).slice(0, 19).replaceAll(/[-:]/g, '')}Z.dump`
  const says = oldest => `volume clock ${Math.floor(Date.now() / 1000)} oldest ${oldest}`
  assert.deepEqual(await after(says('none')), [])
  assert.deepEqual(await after(says(dump(20 * 24))), [])
  assert.deepEqual(await after(says(dump(32 * 24))), [ID], 'a dump on the volume is from before')
  assert.deepEqual(await after(says('none'), dump(26 * 24)), [ID], 'a dump on this computer is from before')
  assert.deepEqual(await after(says('none'), dump(20 * 24)), [])
  assert.deepEqual(await after(says('legan-20200199T000000Z.dump')), [ID], 'nobody knows how old that dump is')
  assert.deepEqual(await after('ssh: no answer'), [ID], 'nobody knows what the volume holds')
  assert.deepEqual(await after(`volume clock ${Math.floor(Date.now() / 1000)}`), [ID], 'the volume did not name its oldest dump')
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

const STEP = 'comparing the rows of other accounts'
const cut = (w, mode, { code = 1, before = 'dep-1', now = 'dep-2', tail = '' } = {}) => {
  w.put(`ssh-erase-${mode}.txt`, `erase-on "${before}"\nerase-step "starting"\nerase-step "${STEP}"\n${tail}`)
  w.put(`ssh-erase-${mode}.txt.code`, String(code))
  w.put('ssh-deployment.txt', `deployment ${now}\n`)
}
const rehearsed = { [ID]: { rehearsedAt: ago(1) } }
const RUNS = {
  count: { args: [ID], ends: /^Nothing was counted\. It is safe to run again\.$/ },
  rehearse: { args: [ID, '--rehearse'], ends: /^The rehearsal failed\. The live account was not touched\. It is safe to run again\.$/ },
  confirm: { args: [ID, '--confirm', ADDRESS], keeps: rehearsed, ends: /^Nothing was erased\. It is safe to run again\.$/ },
  erase: { args: [ID, '--confirm', ADDRESS], keeps: rehearsed, ends: /may be half erased\. Run the same command again: it is safe and goes on from there\.$/ },
  again: { args: ['--again'], keeps: { [ID]: { startedAt: ago(9), erasedAt: ago(9) } }, ends: /could not be erased again\. Run the same command once more: it is safe\.$/ },
}

for (const [mode, { args, keeps, ends }] of Object.entries(RUNS)) {
  test(`${mode}: a failure names the step, the cause and whether to run it again`, async t => {
    const cases = {
      'replaced by a deploy': [w => cut(w, mode), /The server was replaced by a deploy while the command ran/],
      'cut in the answer': [w => cut(w, mode, { tail: 'erase {"outcome":"era' }), /The server was replaced by a deploy/],
      'same server': [w => cut(w, mode, { now: 'dep-1', tail: 'node: error: out of memory\n' }), /exited with 1: node: error: out of memory\. The server is still the same one/],
      'unknown server': [w => cut(w, mode, { now: '' }), /exited with 1 and wrote no message\. A deploy at that moment can do this, but nothing here proves it/],
      'its own message': [w => w.put(`ssh-erase-${mode}.txt`, `erase-step "${STEP}"\nerase ${JSON.stringify({ outcome: 'failed', message: 'value "my salary" for an@example.com is wrong' })}\n`), /value \[hidden\] for \[address\] is wrong/],
      'no message': [w => w.put(`ssh-erase-${mode}.txt`, `erase-step "${STEP}"\nerase ${JSON.stringify({ outcome: 'failed', message: '' })}\n`), /the server gave no reason/],
    }
    for (const [name, [fail, cause]] of Object.entries(cases)) {
      const { w, keep, asked } = setup(t)
      if (keeps) keep(keeps)
      fail(w)
      assert.equal(await run(args, w.io), 1, name)
      const failed = w.lines.find(line => line.startsWith('failed'))
      assert.match(failed, new RegExp(`^failed +${mode} +.*while ${STEP}: `), name)
      assert.match(failed, cause, name)
      assert.match(w.lines.at(-1), ends, name)
      assert.doesNotMatch(w.text(), /salary|@example/, name)
      assert.equal(asked().filter(one => one.startsWith(`${mode} `)).length, 1, `${name}: not tried again by itself`)
    }
  })
}

test('a rehearsal that is cut off drops its copy, and says what to do when it could not', async t => {
  const { w } = setup(t)
  cut(w, 'rehearse')
  w.put('ssh-rehearsal-close.txt.code', '1')
  assert.equal(await run([ID, '--rehearse'], w.io), 1)
  assert.match(w.text(), /failed +clean up +.*exited with 1.*legan_erase_rehearsal may still be there, with a copy of all data\. Run a rehearsal again: it replaces the copy and drops it\./)
})

test('a restore that fails says why, and drops what it had begun', async t => {
  const { w } = setup(t)
  w.put('ssh-rehearsal-open.txt', 'pg_restore: error: could not read from input file\n')
  w.put('ssh-rehearsal-open.txt.code', '1')
  assert.equal(await run([ID, '--rehearse'], w.io), 1)
  assert.match(w.text(), /failed +restore +.*exited with 1: pg_restore: error: could not read from input file/)
  assert.match(w.lines.at(-1), /It is safe to run again\.$/)
  assert.deepEqual(w.calls().at(-1), ['script-args', 'close'])
})
