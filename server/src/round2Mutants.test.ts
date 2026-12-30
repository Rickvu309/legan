import { execFile } from 'node:child_process'
import { appendFileSync, cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
const base = join(import.meta.dirname, 'modules')
const M: [string, string, string, string][] = [
  ['none', 'turns.ts', 'GRACE_MS = 60_000', 'GRACE_MS = 60_000'],
  ['grace 61s', 'turns.ts', 'GRACE_MS = 60_000', 'GRACE_MS = 61_000'],
  ['code reuse ends nothing', 'turns.ts', "if (generation > 0) return 'end'", "if (generation > 0) return 'refuse'"],
  ['old refresh ends nothing', 'turns.ts', "? 'again' : 'end'", "? 'again' : 'refuse'"],
  ['old access never dies', 'turns.ts', '!endedAt && (!replacedAt || inGrace(replacedAt, now))', '!endedAt'],
  ['no connection lock', 'store.ts', ' for no key update`, [id]', '`, [id]'],
  ['ask not locked', 'store.ts', 'person_id = $3 for update`', 'person_id = $3`'],
  ['ask answer ignores expiry', 'store.ts', '!ask || ask.expires_at <= now', '!ask'],
  ['ask answer ignores workspace', 'store.ts', 'ask_hash = $1 and account_id = $2 and person_id = $3', 'ask_hash = $1 and $2::text is not null and person_id = $3'],
  ['ask answer ignores person', 'store.ts', 'ask_hash = $1 and account_id = $2 and person_id = $3', 'ask_hash = $1 and account_id = $2 and $3::text is not null'],
  ['ask open workspace', 'store.ts', '(account_id = $2 and person_id = $3))', '(person_id = $3))'],
  ['challenge form', 'store.ts', "if (!CHALLENGE.test(challenge)) throw", "if (false) throw"],
  ['code edge', 'store.ts', 'code.expires_at <= now', 'code.expires_at < now'],
  ['refresh edge', 'store.ts', 'token.expires_at <= now', 'token.expires_at < now'],
  ['exchange any return address', 'store.ts', 'if (given.redirectUri !== undefined && given.redirectUri !== code.redirect_uri) return null', ''],
  ['return address required', 'store.ts', 'given.redirectUri !== undefined && ', ''],
  ['no replaced mark', 'store.ts', "await tx.query('update grants_tokens set replaced_at = $3 where grant_id = $1 and generation = $2', [grant.id, grant.generation, now])", ''],
  ['mark all generations again', 'store.ts', 'where grant_id = $1 and generation = $2', 'where grant_id = $1 and generation <= $2'],
  ['mark refresh only', 'store.ts', 'where grant_id = $1 and generation = $2', "where grant_id = $1 and generation = $2 and kind = 'refresh'"],
  ['again gives the old generation', 'store.ts', 'return issue(tx, grant, grant.generation, now)', 'return issue(tx, grant, grant.generation - 1, now)'],
  ['token read before the lock', 'store.ts', "const grant = found && (await lockGrant(tx, found.grant_id))\n        if (!grant || grant.client_id !== given.clientId || grant.resource !== resource) return null\n        const { rows: [token] } = await tx.query<{ expires_at: Date; replaced_at: Date | null }>('select expires_at, replaced_at from grants_tokens where token_hash = $1', [sha256(given.token)])", "const { rows: [token] } = await tx.query<{ expires_at: Date; replaced_at: Date | null }>('select expires_at, replaced_at from grants_tokens where token_hash = $1', [sha256(given.token)])\n        const grant = found && (await lockGrant(tx, found.grant_id))\n        if (!grant || grant.client_id !== given.clientId || grant.resource !== resource) return null"],
  ['no erase lock', 'index.ts', "lockFirst: ['select 1 from grants_grants where account_id = (select id from erasing) order by id for update'],", ''],
  ['asks swept with waiting', 'store.ts', 'expires_at <= $1 for update skip locked)\', [now])\n      await db.query(\'delete from grants_grants', 'expires_at <= $1)\', [now])\n      await db.query(\'delete from grants_grants'],
  ['codes never forgotten', 'store.ts', 'where g.ended_at <= $1 for', 'where false and g.ended_at <= $1 for'],
  ['codes of live ones forgotten', 'store.ts', 'where g.ended_at <= $1 for', "where coalesce(g.ended_at, g.created_at) <= $1 for"],
  ['form repeats allowed', 'tokens.ts', 'new Set(pairs.map(([name]) => name)).size === pairs.length ?', 'true ?'],
  ['unknown repeats refused', 'tokens.ts', '.filter(([name]) => fields.includes(name))', ''],
  ['empty counts', 'tokens.ts', 'pairs.filter(([, value]) => value)', 'pairs'],
  ['any content type', 'tokens.ts', "!== 'application/x-www-form-urlencoded') return null", "=== 'x') return null"],
  ['cached', 'tokens.ts', "c.header('cache-control', 'no-store')", ''],
  ['broken body thrown', 'tokens.ts', '.catch(() => null)', ''],
  ['no log of reuse', 'store.ts', "log.warn('grants.refresh_used_again', { grant: grant.id })", ''],
]
test('mutants', async () => {
  const todo = M.entries()
  const work = async () => {
    for (const [i, [name, file, from, to]] of todo) {
      const dir = join(base, `grantsm${i}`)
      cpSync(join(base, 'grants'), dir, { recursive: true })
      const src = readFileSync(join(dir, file), 'utf8')
      if (!src.includes(from)) { appendFileSync(`${process.env['REMOTE_OUT']}/round2-mutants.txt`, `${name}: NOT APPLIED\n`); continue }
      writeFileSync(join(dir, file), src.replace(from, () => to))
      const env = { ...process.env }
      delete env['NODE_TEST_CONTEXT']
      const out = await new Promise<string>(done => execFile(process.execPath, ['--test', '--test-reporter=tap', join(dir, 'tokens.test.ts'), join(dir, 'turns.test.ts')], { env, timeout: 120_000, maxBuffer: 1e8 }, (_e, so, se) => done(so + se)))
      const red = [...out.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map(m => m[1]!.slice(0, 60))
      appendFileSync(`${process.env['REMOTE_OUT']}/round2-mutants.txt`, `${name}: ${red.length ? 'red ' + red.length + ' ' + JSON.stringify(red.slice(0, 2)) : 'GREEN'} ${out.match(/# pass \d+/)?.[0] ?? 'no count'}\n`)
      rmSync(dir, { recursive: true, force: true })
    }
  }
  await Promise.all([work(), work(), work(), work()])
})
