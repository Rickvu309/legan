import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const here = import.meta.dirname
const LOCKED = ' for update skip locked)'
const M: [string, string, string, string][] = [
  ['nothing broken', 'store.ts', 'const MINUTE', 'const MINUTE'],
  ['1 erase without lockFirst', 'index.ts', "        lockFirst: ['select 1 from grants_grants where account_id = (select id from erasing) order by id for update'],\n", ''],
  ['2 grace only for the last rotation', 'store.ts', 'set replaced_at = $3 where grant_id = $1 and generation = $2', "set replaced_at = case when generation = $2 then $3::timestamptz else 'epoch' end where grant_id = $1"],
  ['2 no grace', 'turns.ts', "? 'again' : 'end'", "? 'end' : 'end'"],
  ['3 late refresh does not end', 'turns.ts', "? 'again' : 'end'", "? 'again' : 'refuse'"],
  ['3 only the used token counts as replaced', 'store.ts', "where grant_id = $1 and generation = $2', [grant.id, grant.generation, now]", "where token_hash = $1 and generation = $2', [sha256(given.token), grant.generation, now]"],
  ['4 ask without lock', 'store.ts', 'person_id = $3 for update`', 'person_id = $3`'],
  ['5 return address needed', 'tokens.ts', 'if (!code || !verifier)', 'if (!code || !verifier || !redirectUri)'],
  ['5 return address not compared', 'store.ts', "if (given.redirectUri !== undefined && given.redirectUri !== code.redirect_uri) return null", ''],
  ['6 revoke without token 200', 'tokens.ts', "if (!token) return refused('invalid_request')\n    await", "if (!token) return { status: 200, body: {} }\n    await"],
  ['6 unknown fields count', 'tokens.ts', '.filter(([name]) => fields.includes(name))', ''],
  ['6 repeats allowed', 'tokens.ts', '.size === pairs.length ?', '.size <= pairs.length ?'],
  ['7 empty resource refused', 'tokens.ts', 'pairs.filter(([, value]) => value)', 'pairs'],
  ['8 broken body thrown', 'tokens.ts', 'c.req.text().catch(() => null)', 'c.req.text()'],
  ['9 challenge not checked', 'store.ts', 'if (!CHALLENGE.test(challenge))', 'if (false)'],
  ['10 content type not checked', 'tokens.ts', "!== 'application/x-www-form-urlencoded') return null", "=== 'nothing') return null"],
  ['10 open: person not checked', 'store.ts', 'or (account_id = $2 and person_id = $3))', 'or account_id = $2)'],
  ['10 open: workspace not checked', 'store.ts', 'or (account_id = $2 and person_id = $3))', 'or person_id = $3)'],
  ['10 answer: person not checked', 'store.ts', 'account_id = $2 and person_id = $3 for update', "account_id = $2 and $3 <> '' for update"],
  ['10 answer: workspace not checked', 'store.ts', 'account_id = $2 and person_id = $3 for update', "$2 <> '' and person_id = $3 for update"],
  ['10 sweep waits: asks', 'store.ts', 'from grants_asks where expires_at <= $1' + LOCKED, 'from grants_asks where expires_at <= $1 for update)'],
  ['10 sweep waits: unused', 'store.ts', 'and created_at <= $1' + LOCKED, 'and created_at <= $1 for update)'],
  ['10 sweep waits: tokens', 'store.ts', 'from grants_tokens where expires_at <= $1' + LOCKED, 'from grants_tokens where expires_at <= $1 for update)'],
  ['10 sweep waits: idle', 'store.ts', 'for no key update skip locked)', 'for no key update)'],
  ['10 sweep waits: codes', 'store.ts', 'g.ended_at <= $1' + LOCKED, 'g.ended_at <= $1 for update)'],
  ['10 clock before the lock: code', 'store.ts', "        const grant = code && (await lockGrant(tx, code.grant_id))", "        const early = clock.now()\n        const grant = code && (await lockGrant(tx, code.grant_id))"],
  ['10 clock before the lock: refresh', 'store.ts', "        const grant = found && (await lockGrant(tx, found.grant_id))", "        const early = clock.now()\n        const grant = found && (await lockGrant(tx, found.grant_id))"],
  ['10 clock before the lock: ask', 'store.ts', "        const { rows: [ask] } =", "        const early = clock.now()\n        const { rows: [ask] } ="],
  ['10 no log line', 'store.ts', "log.warn('grants.refresh_used_again', { grant: grant.id })", ''],
  ['11 codes stay', 'store.ts', 'after(now, -FORGET_CODES_MS)', "new Date(0)"],
  ['11 codes go at once', 'store.ts', 'const FORGET_CODES_MS = DAY', 'const FORGET_CODES_MS = 0'],
  ['no lock on the connection', 'store.ts', ' for no key update`, [id]', '`, [id]'],
  ['grace 61 s', 'turns.ts', '60_000', '61_000'],
  ['second code use refused only', 'turns.ts', "if (generation > 0) return 'end'", "if (generation > 0) return 'refuse'"],
  ['code 61 s', 'store.ts', 'const CODE_MS = MINUTE', 'const CODE_MS = MINUTE + 1000'],
  ['ask 31 min', 'store.ts', '30 * MINUTE', '31 * MINUTE'],
  ['access 61 min', 'store.ts', 'ACCESS_MS: number = HOUR', 'ACCESS_MS: number = 61 * MINUTE'],
  ['refresh 61 days', 'store.ts', '60 * DAY', '61 * DAY'],
  ['app not compared', 'store.ts', "grant.client_id !== given.clientId || grant.resource !== resource) return null\n        if", "grant.resource !== resource) return null\n        if"],
  ['challenge not compared', 'store.ts', ' || !timingSafeEqual(sha256(given.verifier), code.challenge)', ''],
  ['app not compared at a refresh', 'store.ts', "grant.client_id !== given.clientId || grant.resource !== resource) return null\n        const { rows: [token]", "grant.resource !== resource) return null\n        const { rows: [token]"],
  ['slash allowed', 'tokens.ts', '?.href === own', "?.href.replace(/\\/$/, '') === own"],
  ['missing resource refused', 'tokens.ts', 'given === undefined || URL.parse(given)?', 'URL.parse(given ?? \'\')?'],
  ['Legan errors', 'tokens.ts', 'body: { error } })', "body: { error: { code: error, message: '' } } as never })"],
  ['plain secrets', 'store.ts', "createHash('sha256').update(value).digest()", "Buffer.from(value.padEnd(32).slice(0, 43))"],
  ['no sweep', 'index.ts', 'platform.every(SWEEP_EVERY_MS, store.sweep)', 'platform.every(SWEEP_EVERY_MS, () => {})'],
]

const run = (dir: string) => new Promise<string>(resolve => {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env
  execFile(process.execPath, ['--test', '--test-reporter=tap', join(dir, 'tokens.test.ts'), join(dir, 'turns.test.ts')], { env, maxBuffer: 1e8, timeout: 120_000 }, (_error, out) => resolve(out))
})

function broken(name: string, text: string, from: string, to: string): string {
  const at = text.indexOf(from)
  assert.ok(at >= 0, `${name}: not found`)
  const changed = text.slice(0, at) + to + text.slice(at + from.length)
  if (!name.includes('clock before')) return changed
  const now = changed.indexOf('const now = clock.now()', at)
  return changed.slice(0, now) + 'const now = early' + changed.slice(now + 'const now = clock.now()'.length)
}

test('each break turns a test red', { timeout: 900_000 }, async () => {
  const left = M.map((one, i) => ({ one, i }))
  const lines: string[] = []
  await Promise.all([0, 1, 2, 3].map(async () => {
    for (let next = left.shift(); next; next = left.shift()) {
      const { one: [name, file, from, to], i } = next
      const dir = `${here}m${i}`
      try {
        const text = broken(name, readFileSync(join(here, file), 'utf8'), from, to)
        cpSync(here, dir, { recursive: true })
        writeFileSync(join(dir, file), text)
        const out = await run(dir)
        const red = [...new Set([...out.matchAll(/^not ok \d+ - (.*)$/gm)].map(m => m[1]))]
        const ok = out.match(/^# pass (\d+)/m)?.[1]
        lines.push(`MUTATION ${String(i).padStart(2)} ${name}: ${ok} pass, ${red.length} red${red.slice(0, 4).map(r => `\n    MUTATION-RED ${i} ${r}`).join('')}`)
      } catch (error) {
        lines.push(`MUTATION ${String(i).padStart(2)} ${name}: NOT RUN ${String(error)}`)
      }
      rmSync(dir, { recursive: true, force: true })
    }
  }))
  assert.fail(`\n${lines.toSorted().join('\n')}`)
})
