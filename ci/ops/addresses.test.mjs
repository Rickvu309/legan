import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { smoke } from '../smoke.mjs'
import { followLinks } from '../verify/live.mjs'
import worker from '../../site/worker/index.js'
import { PRODUCTS } from '../../site/products.js'
import { readList } from '../products.mjs'
import { appsIn, asSwitched, nextOnce, pageProblem, placesOf, readMove, readNext, signInProblem } from './release/address.mjs'
import { listed, startPlatform } from './release/harness.mjs'

const two = (task, factory) => [
  { key: 'task', name: 'Task', main: true, link: '/previous-release/issues?from=old-link', address: task, old: [] },
  ...(factory ? [{ key: 'factory', name: 'Factory', main: false, link: '/previous-release/factory?from=old-link', address: factory, old: [] }] : []),
]
const VERSION = '0123456789abcdef0123456789abcdef01234567'
const failures = results => Object.fromEntries(results.filter(r => !r.ok).map(r => [r.name, r.detail]))

const SITE = 'https://legan.app'
const TASK = 'https://task.legan.app'
const OFFICE = 'https://office.legan.app'
const FACTORY = 'https://factory.legan.app'
const API = 'https://api.example.test'
const PAGE = { fetch: async () => new Response('<!doctype html><title>Legan</title>', { headers: { 'content-type': 'text/html; charset=utf-8' } }) }

function realWorker(t, move, { handsOver = true, next } = {}) {
  const env = { ASSETS: PAGE, BACKEND_ORIGIN: API, SITE_ORIGIN: SITE, TASK_MOVE: move, ...(move === 'split' && { SPLIT_SINCE: '1798000000000' }), ...(next && { NEXT_ADDRESS: next }) }
  const backend = request => {
    const url = new URL(request.url)
    const app = new URL(request.headers.get('x-legan-origin')).host.split('.')[0]
    if (handsOver && url.pathname === '/api/auth/handover/begin') return new Response(null, { status: 302, headers: { location: `${SITE}/api/auth/handover/issue?app=${app}&challenge=c` } })
    if (handsOver && url.pathname === '/api/auth/handover/issue') return new Response(null, { status: 302, headers: { location: `/login?app=${url.searchParams.get('app')}` } })
    return Response.json({ error: { code: 'not_found' } }, { status: 404 })
  }
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const request = new Request(input, init)
    return new URL(request.url).origin === API ? backend(request) : worker.fetch(request, env)
  })
}

test('the page check and the sign-in check read the real Worker right in every state, signed out', async t => {
  for (const move of ['on', 'back', 'split']) {
    await t.test(move, async t => {
      realWorker(t, move)
      assert.equal(await pageProblem(SITE, false), null)
      assert.equal(await pageProblem(OFFICE, true), null)
      assert.equal(await pageProblem(TASK, true, { sendsTo: OFFICE }), null)
      assert.equal(await pageProblem(FACTORY, true, move === 'split' ? {} : { sendsTo: OFFICE }), null)
    })
  }
  await t.test('split: the sign-in of each app ends on the one sign-in page, which names the app', async t => {
    realWorker(t, 'split')
    for (const app of ['office', 'factory']) assert.equal(await signInProblem(`https://${app}.legan.app`, `${SITE}/login?app=${app}`), null, app)
  })
  await t.test('split: a backend that hands nothing over leaves the sign-in at the app, and the check says where it ended', async t => {
    realWorker(t, 'split', { handsOver: false })
    assert.equal(await pageProblem(OFFICE, true), null)
    const problem = await signInProblem(OFFICE, `${SITE}/login?app=office`)
    assert.equal(problem.at, `${OFFICE}/login?here`)
    assert.equal(problem.res.status, 200)
  })
  await t.test('on: the sign-in of the task app is its own page, so it does not end on the one sign-in page', async t => {
    realWorker(t, 'on')
    assert.equal((await signInProblem(OFFICE, `${SITE}/login?app=office`)).at, `${OFFICE}/login`)
  })
})

test('two addresses: both are checked, the new one may be missing only while the move is off, and no installer or api path may redirect', async t => {
  const platform = await startPlatform({ site: { commit: VERSION, dirty: false }, backend: VERSION })
  t.after(() => platform.close())
  const { site, task, factory, state } = platform
  const look = extra => smoke({ site, apps: two(task, factory), version: VERSION, siteVersion: VERSION, ...extra })
  assert.deepEqual(failures(await look()), {})
  state.accepts = [site]
  const off = await look()
  assert.deepEqual(failures(off), {})
  assert.match(off.find(r => r.name === 'Task').detail, /nobody can save there\. Deploy a backend whose product list has .*, or set TASK_ORIGIN=.*Nobody is sent to .* before the move$/)
  assert.match(off.find(r => r.name === 'Factory').detail, /set FACTORY_ORIGIN=.*Nobody is sent to .* before the split$/)
  state.move = 'on'
  assert.deepEqual(Object.keys(failures(await look())), ['Task'])
  assert.match(failures(await look({ move: 'back' })).move, /the move is on, expected back/)
  state.accepts = null
  for (const path of ['/api', '/install.sh', '/install.ps1', '/runner/manifest.json', '/version.json']) {
    state.redirects = [path]
    const all = failures(await look({ siteVersion: null }))
    assert.match(all['site redirects'], new RegExp(`${path.replaceAll('.', '\\.')} answered 302`))
    for (const app of ['Task', 'Factory']) assert.match(all[app], /must never redirect/)
  }
  state.redirects = []
  state.move = 'back'
  assert.deepEqual(failures(await look({ move: 'back' })), {})
  state.move = 'split'
  const inSplit = await look({ move: 'split' })
  assert.deepEqual(failures(inSplit), {})
  assert.deepEqual(inSplit.filter(r => ['Task', 'Factory'].includes(r.name)).map(r => r.detail), [task, factory].map(address => `${new URL(address).host} opens, serves ${VERSION.slice(0, 7)}, saves, and never redirects /api`))
  assert.match(failures(await look({ move: 'on' })).move, /the split is on.*expected on/)
  state.handsOver = false
  const stuck = failures(await look())
  assert.deepEqual(Object.keys(stuck), ['Task', 'Factory'])
  assert.match(stuck.Task, /\/login ended at .*\/login\?here, which answered 200: expected it to end on the page .*\/login\?app=127, the one sign-in$/)
  state.handsOver = true
  state.accepts = [site, task]
  assert.deepEqual(Object.keys(failures(await look())), ['Factory'])
  state.accepts = null
  state.factoryUp = false
  assert.ok(Object.keys(failures(await look())).includes('Factory'))
  state.move = 'on'
  assert.deepEqual(failures(await look()), {})
  assert.ok(Object.keys(failures(await look({ needAt: 'split' }))).includes('Factory'))
  state.factoryUp = true
  state.move = 'back'
  state.framedBy = '*'
  assert.match(failures(await look())['kept page'], /may be framed by \*, expected only/)
  state.framedBy = null
  state.mixed = true
  assert.match(failures(await look()).move, /changing/)
})

test('old links end on the same page in both states, and a wrong target or a redirected installer fails', async t => {
  const platform = await startPlatform({ site: { commit: 'a'.repeat(40) }, backend: 'a'.repeat(40) })
  t.after(() => platform.close())
  const { site, task, factory, state } = platform
  const wrong = steps => steps.filter(step => !step.ok).map(step => step.step)
  assert.deepEqual(wrong(await followLinks({ site, apps: two(task), move: 'never' })), [])
  assert.equal(wrong(await followLinks({ site, apps: two(task), move: 'on' })).length, 3)
  state.move = 'on'
  assert.deepEqual(wrong(await followLinks({ site, apps: two(task), move: 'on' })), [])
  assert.equal(wrong(await followLinks({ site, apps: two(site), move: 'on' })).length, 3)
  state.redirects = ['/install.sh', '/api/health']
  assert.equal(wrong(await followLinks({ site, apps: two(task), move: 'on' })).length, 4)
})

test('every state is read from the live answers, every switch half done is called changing, and a new address that is down leaves the state readable', async t => {
  const platform = await startPlatform({ site: { commit: 'a'.repeat(40) }, backend: 'a'.repeat(40), mixedAnswers: Infinity })
  t.after(() => platform.close())
  const { site, task, factory, state } = platform
  const states = ['never', 'on', 'split', 'back']
  for (const up of [{}, { taskUp: false }, { factoryUp: false }, { taskUp: false, factoryUp: false }]) {
    for (const move of states) {
      Object.assign(state, { move, taskUp: true, factoryUp: true, ...up })
      assert.equal((await readMove(site, two(task, factory))).state, move, `${move}, ${JSON.stringify(up)}`)
    }
  }
  Object.assign(state, { taskUp: true, factoryUp: true })
  for (const from of states) {
    for (const to of states.filter(one => one !== from)) {
      Object.assign(state, { move: from, next: to, mixed: true, answers: 0 })
      assert.equal((await readMove(site, two(task, factory))).state, 'changing', `${from} to ${to}`)
    }
  }
})

test('split: every old link ends at the address of its app, from any address, and signing in stays', async t => {
  const platform = await startPlatform({ site: { commit: 'a'.repeat(40) }, backend: 'a'.repeat(40) })
  t.after(() => platform.close())
  const { site, task, factory, state } = platform
  const wrong = async () => (await followLinks({ site, apps: two(task, factory), move: 'split' })).filter(step => !step.ok).length
  state.move = 'split'
  assert.equal(await wrong(), 0)
  state.redirects = ['/install.sh']
  assert.equal(await wrong(), 3)
  state.redirects = []
  for (const move of ['on', 'never']) {
    state.move = move
    assert.ok(await wrong() >= 3, move)
  }
})

test('every open address of the list gets one line: opens, saves, never redirects /api; a third product and an old address need no code', async t => {
  const platform = await startPlatform({ site: { commit: VERSION, dirty: false }, backend: VERSION })
  t.after(() => platform.close())
  const { site, task, factory, room, before, state } = platform
  const apps = appsIn(JSON.parse(listed(platform)['server/src/platform/products.json']))
  const look = extra => smoke({ site, apps, version: VERSION, siteVersion: VERSION, ...extra })
  const names = ['Task', 'Task, before', 'Factory', 'Room']
  state.move = 'split'
  const fine = await look({ move: 'split' })
  assert.deepEqual(failures(fine), {})
  assert.deepEqual(fine.filter(r => r.detail.endsWith('saves, and never redirects /api')).map(r => r.name), names)
  assert.match(fine.find(r => r.name === 'Task, before').detail, new RegExp(`goes to ${new URL(task).host}, `))
  for (const [i, address] of [task, before, factory, room].entries()) {
    state.accepts = [site, task, before, factory, room].filter(one => one !== address)
    assert.deepEqual(Object.keys(failures(await look())), [names[i]])
  }
  state.accepts = null
  for (const [up, name] of [['roomUp', 'Room'], ['beforeUp', 'Task, before']]) {
    state[up] = false
    assert.ok(Object.keys(failures(await look())).includes(name))
    state[up] = true
  }
  for (const move of ['never', 'on', 'split', 'back']) {
    state.move = move
    assert.equal((await readMove(site, apps)).state, move)
    assert.deepEqual(failures(await look()), {}, move)
  }
  state.redirects = ['/api']
  for (const name of names) assert.match(failures(await look())[name], /\/api answered 302.*must never redirect/)
})

test('an address that is ready gets its own line, is allowed to be wrong until it opens, and an /api that redirects there fails', async t => {
  const platform = await startPlatform({ site: { commit: VERSION, dirty: false }, backend: VERSION })
  t.after(() => platform.close())
  const { site, task, factory, room, before, state } = platform
  Object.assign(state, { move: 'split', ready: ['room'] })
  const apps = appsIn(JSON.parse(listed(platform, { open: ['task', 'factory'] })['server/src/platform/products.json']))
  const look = async () => {
    const results = await smoke({ site, apps, version: VERSION, siteVersion: VERSION })
    return { failed: failures(results), room: results.find(r => r.name === 'Room'), kept: results.find(r => r.name === 'kept page') }
  }
  const fine = await look()
  assert.deepEqual(fine.failed, {})
  assert.match(fine.room.detail, new RegExp(`^${new URL(room).host} goes to ${new URL(task).host}, .*saves, and never redirects /api$`))
  state.accepts = [site, task, before, factory]
  const refused = await look()
  assert.deepEqual([refused.failed, refused.room.note], [{}, true])
  assert.match(refused.room.detail, /the backend refuses every change from .*Nobody is sent to .* before it opens$/)
  assert.doesNotMatch(refused.room.detail, /_ORIGIN/)
  Object.assign(state, { accepts: null, roomUp: false })
  const down = await look()
  assert.deepEqual([down.failed, down.room.note, down.kept.note], [{}, true, true])
  Object.assign(state, { roomUp: true, ready: [] })
  assert.match((await look()).room.detail, /expected \/ to go to .*\/app\/room/)
  Object.assign(state, { ready: ['room'], redirects: ['/api'] })
  assert.match((await look()).failed.Room, /must never redirect/)
})

test('a closed product is no app, its address belongs to the main app, and the published list is what is checked', () => {
  const list = readList(join(import.meta.dirname, '../..'))
  for (const product of list.products) product.open = !['router', 'bot'].includes(product.key)
  assert.deepEqual(appsIn(list).map(app => [app.address, app.old, app.next]), [[OFFICE, [TASK], undefined], [FACTORY, [], undefined]])
  assert.deepEqual(placesOf(appsIn(list)).filter(place => place.isReady).map(({ address, name, home }) => [address, name, home]), [['https://router.legan.app', 'Router', '/router'], ['https://bot.legan.app', 'Bot', '/bot']])
  for (const product of list.products) product.open = true
  assert.deepEqual(appsIn(list).map(app => app.link.split('?')[0]), ['issues', 'factory', 'router', 'bot'].map(word => `/previous-release/${word}`))
})

test('the state of the next address is read right from the real Worker, and one check reads every address before the switch, after it and after going back', async t => {
  for (const [value, state] of [[undefined, 'never'], ['on', 'on'], ['back', 'back']]) await t.test(state, async t => {
    const main = PRODUCTS.find(product => product.key === 'task')
    const today = { ...main }
    t.after(() => Object.assign(main, today))
    Object.assign(main, { address: TASK, nextAddress: OFFICE, oldAddresses: [] })
    realWorker(t, 'split', { next: value })
    const listed = appsIn({ products: PRODUCTS })
    const next = await readNext(listed)
    assert.equal(next.state, state)
    const [first] = asSwitched(listed, next)
    assert.equal(first.address, state === 'on' ? OFFICE : TASK)
    assert.equal(await signInProblem(first.address, `${SITE}/login?app=${state === 'on' ? 'office' : 'task'}`), null)
    assert.equal((await readMove(SITE, asSwitched(listed, next))).state, 'split')
    assert.deepEqual((await followLinks({ site: SITE, apps: asSwitched(listed, next), move: 'split' })).filter(step => !step.ok && !step.step.includes('/install.sh') && !step.step.includes('/api/health')), [])
    const results = await smoke({ site: SITE, apps: listed })
    for (const name of ['next address', 'move', 'kept page']) assert.ok(results.find(r => r.name === name).ok, `${name}: ${results.find(r => r.name === name).detail}`)
  })
})

test('two addresses that lead to each other are called changing, and count as leading people away', async t => {
  const [address, next] = [TASK, 'https://office.legan.app']
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input)
    return url.pathname === '/kept' ? new Response('', { status: 404 }) : new Response(null, { status: 302, headers: { location: `${url.origin === address ? next : address}/` } })
  })
  const { state, leads } = await nextOnce({ address, next })
  assert.deepEqual([state, leads], ['changing', true])
})
