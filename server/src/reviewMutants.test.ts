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
  ['old access never dies', 'turns.ts', '(used === connection.generation || inGrace(connection, used, now))', 'used > 0'],
  ['no connection lock', 'store.ts', ' for no key update`', '`'],
  ['ask not locked', 'store.ts', 'expires_at > $4 for update`', 'expires_at > $4`'],
  ['ask answer ignores expiry', 'store.ts', 'person_id = $3 and expires_at > $4 for update', 'person_id = $3 and $4::timestamptz is not null for update'],
  ['ask answer ignores workspace', 'store.ts', 'ask_hash = $1 and account_id = $2 and person_id = $3', 'ask_hash = $1 and $2::text is not null and person_id = $3'],
  ['ask answer ignores person', 'store.ts', 'ask_hash = $1 and account_id = $2 and person_id = $3', 'ask_hash = $1 and account_id = $2 and $3::text is not null'],
  ['ask open edge', 'store.ts', 'ask_hash = $1 and expires_at > $4 and (person_id', 'ask_hash = $1 and expires_at >= $4 and (person_id'],
  ['ask open workspace', 'store.ts', '(account_id = $2 and person_id = $3))', '(person_id = $3))'],
  ['code edge', 'store.ts', 'code.expires_at <= now', 'code.expires_at < now'],
  ['refresh edge', 'store.ts', 'token.expires_at <= now', 'token.expires_at < now'],
  ['access edge', 'store.ts', 't.expires_at > $2', 't.expires_at >= $2'],
  ['exchange any app', 'store.ts', '!grant || grant.client_id !== given.clientId || grant.resource !== resource || code', '!grant || grant.resource !== resource || code'],
  ['exchange any resource', 'store.ts', 'grant.resource !== resource || code.redirect_uri', 'code.redirect_uri'],
  ['exchange any return address', 'store.ts', ' || code.redirect_uri !== given.redirectUri', ''],
  ['no verifier form', 'store.ts', '!VERIFIER.test(given.verifier) || ', ''],
  ['no challenge', 'store.ts', ' || !timingSafeEqual(sha256(given.verifier), code.challenge)', ''],
  ['refresh any app', 'store.ts', 'grant.client_id !== given.clientId || grant.resource !== resource || token', 'grant.resource !== resource || token'],
  ['refresh any resource', 'store.ts', 'grant.resource !== resource || token', 'token'],
  ['refresh with access', 'store.ts', "token_hash = $1 and kind = 'refresh'", 'token_hash = $1'],
  ['access with refresh', 'store.ts', "t.kind = 'access' and ", ''],
  ['access any resource', 'store.ts', 'and g.resource = $3', 'and $3::text is not null'],
  ['end keeps tokens', 'store.ts', "await tx.query('delete from grants_tokens where grant_id = $1', [id])", ''],
  ['end sets no time', 'store.ts', 'set ended_at = $2 where id = $1 and ended_at is null', 'set used_at = $2 where id = $1 and ended_at is null'],
  ['revoke unlocked', 'store.ts', 'if (found && (await lockGrant(tx, found.grant_id)))', 'if (found)'],
  ['refresh life 61d', 'store.ts', '60 * 24 * HOUR', '61 * 24 * HOUR'],
  ['sweep of codes takes connected', 'store.ts', 'where connected_at is null and created_at', 'where created_at'],
  ['sweep skips no lock', 'store.ts', ' for update skip locked)', ')'],
  ['sweep ends early', 'store.ts', '-REFRESH_MS - GRACE_MS', '-REFRESH_MS'],
  ['form repeats allowed', 'tokens.ts', 'form.size === pairs.length ? form : null', 'form'],
  ['any content type', 'tokens.ts', "!== 'application/x-www-form-urlencoded') return null", "=== 'x') return null"],
  ['cached', 'tokens.ts', "c.header('cache-control', 'no-store')", ''],
  ['no grant id in log', 'store.ts', "log.warn('grants.refresh_used_again', { grant: grant.id })", ''],
  ['clock before the lock', 'store.ts', "const grant = token && (await lockGrant(tx, token.grant_id))\n        const now = clock.now()", "const now = clock.now()\n        const grant = token && (await lockGrant(tx, token.grant_id))"],
  ['chosen level ignored', 'store.ts', 'ask.resource, choice.level,', "ask.resource, 'act',"],
]
test('mutants', async () => {
  const todo = M.entries()
  const work = async () => {
    for (const [i, [name, file, from, to]] of todo) {
      const dir = join(base, `grantsm${i}`)
      cpSync(join(base, 'grants'), dir, { recursive: true })
      const src = readFileSync(join(dir, file), 'utf8')
      if (!src.includes(from)) { appendFileSync(`${process.env['REMOTE_OUT']}/mutants.txt`, `${name}: NOT APPLIED\n`); continue }
      writeFileSync(join(dir, file), src.replace(from, () => to))
      const env = { ...process.env }
      delete env['NODE_TEST_CONTEXT']
      const out = await new Promise<string>(done => execFile(process.execPath, ['--test', '--test-reporter=tap', join(dir, 'tokens.test.ts'), join(dir, 'turns.test.ts')], { env, timeout: 120_000, maxBuffer: 1e8 }, (_e, so, se) => done(so + se)))
      const red = [...out.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map(m => m[1]!.slice(0, 60))
      appendFileSync(`${process.env['REMOTE_OUT']}/mutants.txt`, `${name}: ${red.length ? 'red ' + red.length + ' ' + JSON.stringify(red.slice(0, 2)) : 'GREEN'} ${out.match(/# pass \d+/)?.[0] ?? 'no count'}\n`)
      rmSync(dir, { recursive: true, force: true })
    }
  }
  await Promise.all([work(), work(), work(), work()])
})
