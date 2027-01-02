import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { COPIES, LIST, PARTS, problemsIn, readList, stepsIn } from '../products.mjs'
import { check } from './products.mjs'

const REPO = resolve(import.meta.dirname, '../..')
const KEPT = 'site/src/kept.js'
const kept = readFileSync(join(REPO, KEPT), 'utf8')
const published = () => readList(REPO)
const list = () => {
  const now = published()
  for (const one of now.products) if (['router', 'bot'].includes(one.key)) Object.assign(one, { open: false, ready: true })
  return now
}
const product = (from, key) => from.products.find(one => one.key === key)
const opened = { open: true, ready: undefined, icon: 'project' }

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'legan-products-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  execFileSync('git', ['init', '-q'], { cwd: root })
  const write = (file, text) => {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  const publish = now => {
    write(LIST, JSON.stringify(now))
    for (const [file, render] of Object.entries(COPIES)) write(file, render(now))
    for (const [file, render] of Object.entries(PARTS)) write(file, render(now, readFileSync(join(REPO, file), 'utf8')))
  }
  publish(list())
  for (const { docs } of list().products) write(`docs-site/content/docs${docs}${docs === '/software-factory' ? '/index' : ''}.mdx`, 'A page.')
  return { write, remove: file => rmSync(join(root, file)), publish, problems: () => check({ root }) }
}

test('a changed stage is one edit, and a copy left behind is named', t => {
  const { write, publish, problems } = setup(t)
  assert.deepEqual(problems(), [])
  const now = list()
  product(now, 'factory').stage = 'Available'
  write(LIST, JSON.stringify(now))
  assert.deepEqual(problems(), ['site/products.js', 'docs-site/src/products.mjs', 'app/src/choose/products.ts'].map(file => `${file} is not what ${LIST} says.`))
  publish(now)
  assert.deepEqual(problems(), [])
})

test('a product address written by hand in code is a problem; a test, a mail address and another of our sites are not', t => {
  const { write, problems } = setup(t)
  write('site/worker/links.js', "export const at = 'https://task.legan.app'\n")
  write('app/src/lib/links.ts', "export const docs = 'https://docs.legan.app'\nexport const mail = 'task@in.legan.app'\n")
  write('app/src/lib/links.test.ts', "const at = 'https://factory.legan.app'\n")
  assert.deepEqual(problems(), ['site/worker/links.js writes task.legan.app by hand.'])
})

test('a public page may link to an open address, and to a closed one only after it opens', t => {
  const { write, publish, problems } = setup(t)
  write('site/src/index.html', '<a href="https://task.legan.app">Task</a><a href="https://router.legan.app/hubs">Router</a>')
  write('docs-site/content/docs/bot.mdx', 'Open [Bot](https://bot.legan.app).')
  assert.deepEqual(problems(), ['docs-site/content/docs/bot.mdx names bot.legan.app, which is not open.', 'site/src/index.html names router.legan.app, which is not open.'])
  const now = list()
  for (const key of ['router', 'bot']) Object.assign(product(now, key), opened)
  publish(now)
  assert.deepEqual(problems(), [])
})

test('the next address of a product is written by hand nowhere, and no public page names it before it is the address', t => {
  const { write, publish, problems } = setup(t)
  const now = list()
  product(now, 'task').nextAddress = 'https://desk.legan.app'
  publish(now)
  write('server/src/links.ts', "export const at = 'https://desk.legan.app'\n")
  write('docs-site/content/docs/desk.mdx', 'Open [Desk](https://desk.legan.app).')
  assert.deepEqual(problems(), ['server/src/links.ts writes desk.legan.app by hand.', 'docs-site/content/docs/desk.mdx names desk.legan.app, which is not open.'])
})

test('the docs page a product names on the sign-in page has to exist', t => {
  const { publish, problems } = setup(t)
  const now = list()
  product(now, 'bot').docs = '/channels/gone'
  publish(now)
  assert.deepEqual(problems(), [`${LIST}: bot: its docs page /channels/gone is not in docs-site/content/docs.`])
  for (const docs of [undefined, '', 'channels/telegram', 'https://a.test/x', '/a b', '/']) assert.match(problemsIn({ ...now, products: now.products.map(one => (one.key === 'bot' ? { ...one, docs } : one)) }).join(), /bot: docs is not the path/)
})

test('a list that is not whole says what is wrong', () => {
  const wrong = change => {
    const now = list()
    change(now)
    return problemsIn(now).join('; ')
  }
  assert.equal(wrong(() => {}), '')
  assert.match(wrong(now => (product(now, 'task').stage = 'beta')), /stage of task/)
  assert.match(wrong(now => (product(now, 'router').parts[0].stage = 'Soon')), /stage of hub/)
  assert.match(wrong(now => product(now, 'router').pages.push('factory')), /two products own the pages under \/factory/)
  assert.match(wrong(now => (product(now, 'task').pages = ['issues'])), /exactly one open product/)
  assert.match(wrong(now => (product(now, 'bot').address = 'https://bot.example.com')), /not an address like/)
  assert.match(wrong(now => (product(now, 'task').oldAddresses = ['https://factory.legan.app'])), /written twice/)
  assert.match(wrong(now => (product(now, 'task').nextAddress = 'https://factory.legan.app')), /written twice/)
  assert.match(wrong(now => (product(now, 'task').nextAddress = 'https://office.example.com')), /not an address like/)
  assert.match(wrong(now => (product(now, 'task').nextAddress = '')), /not an address like/)
  assert.match(wrong(now => (product(now, 'factory').nextAddress = 'https://plant.legan.app')), /only the main product/)
  assert.match(wrong(now => Object.assign(product(now, 'bot'), { open: true, ready: undefined, icon: undefined })), /needs its icon/)
  for (const change of [{ ready: false }, { ready: 'yes' }, { ready: true, open: true, icon: 'project' }]) assert.match(wrong(now => Object.assign(product(now, 'bot'), change)), /bot: ready is written/)
  assert.match(wrong(now => Object.assign(product(now, 'bot'), { open: false, ready: true, oldAddresses: ['https://chat.legan.app'] })), /bot: .*no old addresses yet/)
  for (const { key } of list().products) assert.match(wrong(now => delete product(now, key).drafts), new RegExp(`${key}: .*unsent text`))
  for (const drafts of ['bot', '*', null, {}]) assert.match(wrong(now => (product(now, 'bot').drafts = drafts)), /bot: drafts does not say/)
  assert.match(wrong(now => (product(now, 'task').drafts = ['work'])), /task: .*takes the unsent text too/)
  assert.match(wrong(now => (product(now, 'bot').drafts = ['attempt'])), /two products own the unsent text under attempt/)
  for (const word of ['attempt:', 'Bot', '', 1, 'a|b']) assert.match(wrong(now => (product(now, 'bot').drafts = [word])), /not the first word of a draft key/)
  assert.match(wrong(now => delete now.onForEveryone.BOT_THREAD), /not in onForEveryone/)
})

test('whose unsent text is whose comes from the list, and one place left behind is named', t => {
  const { write, remove, publish, problems } = setup(t)
  const now = list()
  product(now, 'router').drafts = ['router', 'router-rule']
  for (const [file, render] of Object.entries(PARTS)) assert.equal(render(now, kept), kept, `${file}: until it opens, its text is the main app’s`)
  Object.assign(product(now, 'router'), opened)
  write(LIST, JSON.stringify(now))
  assert.deepEqual(problems().filter(problem => /remote|kept/.test(problem)), ['app/src/lib/remote/owners.ts', KEPT].map(file => `${file} is not what ${LIST} says.`))
  publish(now)
  assert.deepEqual(problems(), [])
  write(KEPT, kept.replace(/^  const OWNERS = .*\n/m, ''))
  assert.match(problems().join(), /has lost its two lines/)
  write(KEPT, `${PARTS[KEPT](now, kept)}const at = 'https://bot.legan.app'\n`)
  assert.deepEqual(problems(), [`${KEPT} names bot.legan.app, which is not open.`])
  remove(KEPT)
  assert.match(problems().join(), /has lost its two lines/)
})

test('the site copy gives the full line only when its setting is on for everyone, and no link to an address that is not open', async () => {
  const from = async now => import('data:text/javascript,' + encodeURIComponent(COPIES['site/products.js'](now)))
  const { PRODUCTS, lineOf, linkOf } = await from(list())
  const bot = PRODUCTS.find(one => one.key === 'bot')
  assert.equal(lineOf(bot, { BOT_THREAD: false }), bot.line)
  assert.equal(lineOf(bot, { BOT_THREAD: true }), bot.fullLine)
  assert.deepEqual(PRODUCTS.map(linkOf), ['https://office.legan.app', 'https://factory.legan.app', null, null])
  const on = list()
  const live = await from(on)
  assert.equal(live.lineOf(live.PRODUCTS.find(one => one.key === 'bot')), bot.fullLine)
})

test('the sign-in page knows an open product by every address it has or had, and never one that is not open', () => {
  const now = list()
  Object.assign(product(now, 'task'), { address: 'https://office.legan.app', oldAddresses: ['https://task.legan.app'] })
  assert.match(COPIES['app/src/auth/products.ts'](now), /\[\n  \["office",\{"name":"Office","docs":"[^"]+"\}\],\n  \["task",\{"name":"Office",.*\],\n  \["factory",\{"name":"Factory",.*\],\n\]\)/)
})

test('a new open product is on the choose page with its own words, from the list alone', () => {
  const now = list()
  now.products.push({ key: 'crm', name: 'CRM', icon: 'project', line: 'Keep customers.', address: 'https://crm.legan.app', open: true, pages: ['customers'], home: '/customers', docs: '/product/customers', drafts: ['customer'], oldAddresses: [], stage: 'Beta' })
  assert.deepEqual(problemsIn(now), [])
  const choose = COPIES['app/src/choose/products.ts'](now)
  assert.ok(choose.includes('{"key":"crm","name":"CRM","icon":"project","line":"Keep customers.","home":"/customers","stage":"Beta","minor":false}'))
  assert.ok(!choose.split('SHORTCUTS')[0].includes('"bot"'))
})

test('the choose page takes a stage and a text from the list, and one typed there by hand is a problem', t => {
  const { write, problems } = setup(t)
  const shortcuts = now => COPIES['app/src/choose/products.ts'](now).split('SHORTCUTS')[1]
  const now = list()
  now.onForEveryone.BOT_THREAD = false
  Object.assign(product(now, 'bot'), { stage: 'Available', chooseLine: 'Talk with Legan.' })
  delete product(now, 'router').chooseLine
  assert.ok(shortcuts(now).includes('{"key":"bot","name":"Bot","line":"Talk with Legan.","home":"/bot","stage":"Available","minor":true}'))
  assert.ok(!shortcuts(now).includes('"router"'))
  const { chooseLine, fullChooseLine } = product(list(), 'bot')
  for (const text of [chooseLine, fullChooseLine]) {
    write('app/src/choose/apps.ts', `export const bot = { stage: 'Beta', text: '${text}' }\n`)
    assert.deepEqual(problems(), ['Beta', text].map(word => `app/src/choose/apps.ts writes “${word}” by hand.`))
  }
})

test('the choose page gives the full text only when its setting is on for everyone', () => {
  const now = list()
  const { chooseLine, fullChooseLine } = product(now, 'bot')
  const copied = () => [chooseLine, fullChooseLine].map(text => COPIES['app/src/choose/products.ts'](now).includes(JSON.stringify(text)))
  now.onForEveryone.BOT_THREAD = false
  assert.deepEqual(copied(), [true, false])
  now.onForEveryone.BOT_THREAD = true
  assert.deepEqual(copied(), [false, true])
  const wrong = (key, change) => problemsIn({ ...now, products: now.products.map(one => (one.key === key ? { ...one, ...change } : one)) }).join('; ')
  for (const text of ['', ' ', 1]) for (const field of ['chooseLine', 'fullChooseLine']) assert.match(wrong('bot', { [field]: text }), new RegExp(`bot: ${field} is a text`))
  assert.match(wrong('bot', { chooseLine: undefined }), /bot: fullChooseLine needs a chooseLine and a setting/)
  assert.match(wrong('task', { fullChooseLine }), /task: fullChooseLine needs a chooseLine and a setting/)
})

test('a step names a product once its address is open, and Legan until then; an unknown key is a problem', () => {
  const now = list()
  now.steps = [{ who: '{router}', text: 'picks a computer for {task}.' }]
  const taskName = product(now, 'task').name
  assert.deepEqual(stepsIn(now), [{ who: 'Legan', text: `picks a computer for ${taskName}.` }])
  Object.assign(product(now, 'router'), opened)
  assert.deepEqual(stepsIn(now), [{ who: 'Router', text: `picks a computer for ${taskName}.` }])
  now.steps = [{ who: '{offcie}', text: 'holds the work.' }]
  assert.deepEqual(problemsIn(now), ['a step names {offcie}, which is not the key of a product'])
  now.steps = []
  assert.deepEqual(problemsIn(now), ['steps is empty'])
})
