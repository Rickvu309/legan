// @ts-nocheck
import { test } from 'node:test'
test('mutations', { skip: !process.env.CI }, async () => {
  const { spawnSync } = await import('node:child_process')
  const { readFileSync, writeFileSync } = await import('node:fs')
  const root = new URL('../../../../', import.meta.url).pathname
  const S = 'server/src/modules/identity/handover.ts', L = 'app/src/auth/live.ts', P = 'app/src/lib/address.ts'
  const W = 'site/worker/addresses.js'
  const list = [
    [S, 'const MAX_ROUNDS = 3', 'const MAX_ROUNDS = 3'], [L, 'const RESEND_WAIT = 60', 'const RESEND_WAIT = 60'], [W, ' || path === AUTHORIZE', ' || path === AUTHORIZE'], [W, ' || path === AUTHORIZE', ''], [W, 'path === AUTHORIZE', "path.startsWith('/oauth')"], [W, 'path === AUTHORIZE', "path.endsWith('/authorize')"],
    [S, '  if (isConsent(next)) return next\n', ''], [S, '[A-Za-z0-9_-]{43}$/.test(next)\n', '[A-Za-z0-9_-]{43}/.test(next)\n'], [S, '[A-Za-z0-9_-]{43}$/.test(next)\n', '[A-Za-z0-9_-]{42,44}$/.test(next)\n'], [S, '[A-Za-z0-9_-]{43}$/.test(next)\n', '[A-Za-z0-9_-]{43}$/i.test(next)\n'],
    [S, 'return isConsent(next) ? { app: null, next } : null', 'return null'], [S, 'return isConsent(next) ? { app: null, next } : null', 'return next ? { app: null, next } : null'], [S, "withNext(app ? `/login?open&app=${app}` : '/login?open', next)", 'withNext(`/login?open&app=${app}`, next)'],
    [L, ' ?? consentIn(where)', ''], [L, 'return consent ? { next: consent } : {}', 'return {}'], [L, 'await env.auth.start(s.address, goalIn(env.location()))', 'await env.auth.start(s.address)'], [L, "next?.startsWith('/oauth/') ? next : null", 'next'], [L, 'if (app) return', 'if (app && !consentIn(place)) return'],
    [P, "first === 'login' || first === 'oauth' ||", "first === 'login' ||"], [P, '  if (CONSENT.test(next)) return next\n', ''], [P, '{43}$/', '{43}/'],
  ]
  for (const [file, from, to] of list) {
    const src = readFileSync(root + file, 'utf8')
    if (!src.includes(from)) { console.log('MUTANT NOT APPLIED ' + from); continue }
    writeFileSync(root + file, src.replace(from, to))
    const [cwd, files] = file === W ? ['site', ['worker/addresses.test.mjs', 'worker/address.test.mjs', 'test/each-part.test.mjs']] : file === S ? ['server', ['src/modules/identity/handover.test.ts']] : ['app', ['src/auth/live.test.ts', 'src/lib/address.test.ts']]
    const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd: root + cwd, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT')), encoding: 'utf8' })
    writeFileSync(root + file, src)
    console.log(`MUTANT ${r.status ? 'red  ' : 'GREEN'} ${file}: ${JSON.stringify(from.trim())} -> ${JSON.stringify(to.trim())} ${/# pass \d+/.exec(r.stdout)?.[0]} ${/# fail \d+/.exec(r.stdout)?.[0]}`)
  }
})
