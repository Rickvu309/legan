import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import type { IssueFile } from '../../../../shared/index.ts'
import { Browser } from '../remote/testing/browser.test.ts'
import type { Page } from '../remote/testing/browser.test.ts'

Object.assign(createRequire(import.meta.url)('react') as object, { useSyncExternalStore: (_: unknown, read: () => unknown) => read() })
const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')

function picker(tab: Tab, draft: Draft = DRAFT) {
  let uploads: ReturnType<Lists['useKeptUploads']> | undefined
  function Picker() {
    uploads = tab.useKeptUploads(draft)
    return null
  }
  renderToStaticMarkup(createElement(Picker))
  assert.ok(uploads)
  return uploads
}

type Draft = 'comment:ENG-1' | 'issue:eng' | 'issue:ops' | 'issue:hr' | 'session:ses-1' | 'work'
type Lists = typeof import('./keptList.ts')
type Tab = Lists & { page: Page; store: typeof import('../store.ts') }

const DRAFT: Draft = 'comment:ENG-1'
const SETTLED = 4000
const file = (name: string): IssueFile => ({ fileId: `file-${name}`, name, size: 4, text: 'ok', lineCount: 1, truncated: false })

async function open(browser: Browser): Promise<Tab> {
  const page = await browser.open()
  const at = (path: string) => `${new URL(path, import.meta.url).href}?page=${page.id}`
  const lists = await import(at('./keptList.ts')) as Lists
  await browser.clock.run(SETTLED)
  assert.ok(page.started)
  return { ...lists, page, store: await import(at('../store.ts')) as Tab['store'] }
}

async function tabs(count = 2, browser = new Browser()): Promise<{ browser: Browser; all: Tab[]; settle: () => Promise<void> }> {
  const all: Tab[] = []
  for (let i = 0; i < count; i++) all.push(await open(browser))
  return { browser, all, settle: () => browser.clock.run(SETTLED) }
}

type Listed = Parameters<Lists['clearFiles']>[1]

const start = (tab: Tab, key: string, draft: Draft = DRAFT) => tab.changeFiles(tab.filesKey(draft), list => [...list, { key, name: key, state: 'uploading', progress: 0 }])
const finish = (tab: Tab, key: string, draft: Draft = DRAFT) => tab.changeFiles(tab.filesKey(draft), list => list.map(f => (f.key === key ? { ...f, ...file(key), state: 'ready' } : f)), key)
const attach = (tab: Tab, key: string, draft: Draft = DRAFT) => { start(tab, key, draft); finish(tab, key, draft) }
const remove = (tab: Tab, key: string, draft: Draft = DRAFT) => tab.removeFile(tab.filesKey(draft), key)

function files(tab: Tab, draft: Draft = DRAFT): Listed {
  let found: Listed = []
  tab.changeFiles(tab.filesKey(draft), list => { found = list; return list })
  return found
}

const send = (tab: Tab, draft: Draft = DRAFT) => tab.clearFiles(tab.filesKey(draft), files(tab, draft))
const shown = (tab: Tab, draft: Draft = DRAFT): string[] => files(tab, draft).map(f => `${f.name} ${f.state}`).toSorted()

async function reloaded(browser: Browser, draft: Draft = DRAFT): Promise<string[]> {
  for (const page of browser.pages) page.close()
  return shown(await open(browser), draft)
}

async function bothShow(name: string, draft: Draft = DRAFT) {
  const browser = new Browser()
  const one = await open(browser)
  attach(one, name, draft)
  await browser.clock.run(SETTLED)
  const two = await open(browser)
  assert.deepEqual(shown(two, draft), [`${name} ready`])
  return { browser, one, two, settle: () => browser.clock.run(SETTLED) }
}

for (const draft of [DRAFT, 'session:ses-1'] as const) for (const gap of [1, 50, 290, 310, 4000]) {
  test(`${draft}: a file sent from one tab stays sent when the other attaches another file ${gap} ms later`, async () => {
    const { browser, one, two, settle } = await bothShow('sent', draft)
    send(one, draft)
    await browser.clock.run(gap)
    attach(two, 'new', draft)
    await settle()
    assert.deepEqual([shown(two, draft), await reloaded(browser, draft)], [['new ready'], ['new ready']])
  })
}

test('a file removed in one tab does not come back through the other', async () => {
  const { browser, one, two, settle } = await bothShow('gone')
  remove(two, 'gone')
  await settle()
  attach(one, 'new')
  assert.deepEqual([shown(two), await reloaded(browser)], [[], ['new ready']])
})

test('a tab keeps the files it attached to itself, and a reload shows both lists', async () => {
  const { browser, all: [one, two], settle } = await tabs()
  attach(one!, 'first')
  await settle()
  attach(two!, 'second')
  await settle()
  assert.deepEqual([shown(one!), shown(two!), await reloaded(browser)], [['first ready'], ['second ready'], ['first ready', 'second ready']])
})

test('a tab that only hears of a removal writes nothing, so its older list replaces no newer file', async () => {
  const { browser, one, two, settle } = await bothShow('gone')
  attach(one, 'new')
  await settle()
  remove(one, 'gone')
  await settle()
  assert.deepEqual([shown(two), await reloaded(browser)], [[], ['new ready']])
})

test('a tab whose list was stored, and replaced by another tab since, does not write it again when it hears of a removal', async () => {
  const { browser, one, two, settle } = await bothShow('gone')
  attach(two, 'new')
  await settle()
  remove(two, 'gone')
  await settle()
  assert.deepEqual([shown(one), await reloaded(browser)], [[], ['new ready']])
})

test('a tab that hears of a removal at the moment the other attaches does not write its list over that file', async () => {
  const { browser, two, settle } = await bothShow('gone')
  attach(two, 'new')
  remove(two, 'gone')
  await settle()
  assert.deepEqual(await reloaded(browser), ['new ready'])
})

test('a tab opened during an upload can send without taking that file from the tab that uploads it', async () => {
  const { browser, all: [one], settle } = await tabs(1)
  start(one!, 'slow')
  await settle()
  const two = await open(browser)
  assert.deepEqual(shown(two), ['slow failed'])
  send(two)
  await settle()
  finish(one!, 'slow')
  await settle()
  assert.deepEqual([shown(one!), await reloaded(browser)], [['slow ready'], ['slow ready']])
})

test('two tabs that move the same new issue to the same team keep its file', async () => {
  const { browser, one, two, settle } = await bothShow('report', 'issue:eng')
  for (const tab of [one, two]) {
    tab.moveFiles(tab.filesKey('issue:eng'), tab.filesKey('issue:ops'))
    await settle()
  }
  const kept = ['report ready']
  assert.deepEqual([shown(one, 'issue:ops'), shown(two, 'issue:ops'), await reloaded(browser, 'issue:ops')], [kept, kept, kept])
})

test('two different new issues side by side share no file, and sending one takes nothing from the other', async () => {
  const { browser, all: [one, two], settle } = await tabs()
  attach(one!, 'a', 'issue:eng')
  await settle()
  attach(two!, 'b', 'issue:eng')
  await settle()
  assert.deepEqual([shown(one!, 'issue:eng'), shown(two!, 'issue:eng')], [['a ready'], ['b ready']])
  send(one!, 'issue:eng')
  await settle()
  assert.deepEqual(shown(two!, 'issue:eng'), ['b ready'])
  attach(two!, 'c', 'issue:eng')
  assert.deepEqual(await reloaded(browser, 'issue:eng'), ['b ready', 'c ready'])
})

for (const gap of [-400, -310, -290, -1, 0, 1, 290, 400]) {
  test(`the uploading tab keeps its file when another dismisses an unfinished copy at ${gap} ms`, async () => {
    const { browser, all: [one], settle } = await tabs(1)
    start(one!, 'slow')
    await settle()
    const two = await open(browser)
    const [first, then] = gap <= 0 ? [() => picker(two).remove('slow'), () => finish(one!, 'slow')] : [() => finish(one!, 'slow'), () => picker(two).remove('slow')]
    first()
    await browser.clock.run(Math.abs(gap))
    then()
    await settle()
    assert.deepEqual([shown(one!), shown(two), await reloaded(browser)], [['slow ready'], [], ['slow ready']])
  })
}

test('files put back after a send that failed come back under the same key, also the second time and in either tab', async () => {
  const { browser, one, two, settle } = await bothShow('report')
  for (const tab of [one, one, two]) {
    send(tab)
    await settle()
    tab.putBackFiles(DRAFT, [file('report')])
    await settle()
    assert.deepEqual(shown(tab), ['report ready'])
  }
  assert.deepEqual(await reloaded(browser), ['report ready'])
})

for (const gap of [1, 50, 4000]) test(`files kept until they are sent do not come back through the other tab when it attaches another file ${gap} ms later`, async () => {
  const { browser, all: [one], settle } = await tabs(1)
  const sent = one!.putBackFiles(DRAFT, [file('report')])
  await settle()
  const two = await open(browser)
  assert.deepEqual(shown(two), ['report ready'])
  sent()
  await browser.clock.run(gap)
  attach(two, 'new')
  await settle()
  assert.deepEqual([shown(two), await reloaded(browser)], [['new ready'], ['new ready']])
})

const OTHER: Draft = 'session:ses-1'

async function inTwoBoxes() {
  const browser = new Browser()
  const settle = () => browser.clock.run(SETTLED)
  const one = await open(browser)
  for (const draft of [DRAFT, OTHER]) one.putBackFiles(draft, [file('report')])
  await settle()
  const two = await open(browser)
  const boxes = (tab: Tab) => [shown(tab), shown(tab, OTHER)]
  const both = [['report ready'], ['report ready']]
  assert.deepEqual([boxes(one), boxes(two)], [both, both])
  return { browser, one, two, settle, boxes }
}

for (const [what, act] of [['sent', send], ['removed', (tab: Tab, draft: Draft) => remove(tab, 'file-report', draft)]] as const) for (const [from, stays] of [[DRAFT, OTHER], [OTHER, DRAFT]] as const) {
  test(`a stored file in two boxes that is ${what} from ${from} stays in ${stays} in every tab, also after a file is attached there`, async () => {
    const { browser, one, two, settle } = await inTwoBoxes()
    act(one, from)
    const three = await open(browser)
    await settle()
    for (const tab of [one, two, three]) assert.deepEqual([shown(tab, from), shown(tab, stays)], [[], ['report ready']])
    attach(two, 'new', stays)
    await settle()
    for (const page of browser.pages) page.close()
    const later = await open(browser)
    assert.deepEqual([shown(later, from), shown(later, stays)], [[], ['new ready', 'report ready']])
  })
}

test('a stored file that is sent from both of its boxes leaves both, and one put back in one box comes back only there', async () => {
  const { browser, one, two, settle, boxes } = await inTwoBoxes()
  for (const draft of [DRAFT, OTHER]) send(one, draft)
  const three = await open(browser)
  assert.deepEqual([boxes(two), boxes(three)], [[[], []], [[], []]])
  two.putBackFiles(OTHER, [file('report')])
  await settle()
  assert.deepEqual(boxes(two), [[], ['report ready']])
})

test('a file kept in a box until it is sent leaves only that box in every tab when it is sent', async () => {
  const { browser, all: [one], settle } = await tabs(1)
  one!.putBackFiles(DRAFT, [file('report')])
  const sent = one!.putBackFiles(OTHER, [file('report')])
  await settle()
  const two = await open(browser)
  sent()
  await settle()
  for (const tab of [one!, two]) assert.deepEqual([shown(tab), shown(tab, OTHER)], [['report ready'], []])
})

test('beside a tab whose messages name no box, a file it sent leaves every box here, and it hears what is sent here', async () => {
  const { browser, one, two, settle, boxes } = await inTwoBoxes()
  const Channel = (one.page['window']() as { BroadcastChannel: typeof BroadcastChannel }).BroadcastChannel
  const older = new Channel('legan.files')
  const heard: { who: string; keys: string[] }[] = []
  older.onmessage = ({ data }: MessageEvent<{ who: string; keys: string[] }>) => { heard.push(data) }
  send(two)
  await settle()
  assert.deepEqual(heard.map(({ keys }) => keys), [['file-report']])
  assert.deepEqual(boxes(one), [[], ['report ready']])
  older.postMessage({ who: heard[0]!.who, keys: ['file-report'] })
  await settle()
  assert.deepEqual(boxes(two), [[], []])
  assert.ok(browser.pages.length)
})

test('a file sent from a new issue after it changed its team leaves the tab that still shows the earlier team', async () => {
  const { browser, one, two, settle } = await bothShow('report', 'issue:eng')
  one.moveFiles(one.filesKey('issue:eng'), one.filesKey('issue:ops'))
  await settle()
  send(one, 'issue:ops')
  await settle()
  attach(two, 'new', 'issue:eng')
  await settle()
  assert.deepEqual([shown(two, 'issue:eng'), await reloaded(browser, 'issue:eng')], [['new ready'], ['new ready']])
})

test('a file put back is not taken away again by a tab that starts', async () => {
  const { browser, one, settle } = await bothShow('report')
  for (let time = 0; time < 2; time++) {
    send(one)
    one.putBackFiles(DRAFT, [file('report')])
  }
  const three = await open(browser)
  await settle()
  assert.deepEqual([shown(one), shown(three)], [['report ready'], ['report ready']])
})

test('what a starting tab asks for reaches only that tab, so a file put back elsewhere stays', async () => {
  const { browser, one, two } = await bothShow('report')
  send(one)
  await browser.clock.run(10)
  one.putBackFiles(DRAFT, [file('report')])
  send(one)
  await browser.clock.run(10)
  two.putBackFiles(DRAFT, [file('report')])
  await open(browser)
  assert.deepEqual(shown(two), ['report ready'])
})

test('the same file attached again after it was sent is kept', async () => {
  const { browser, one, two, settle } = await bothShow('upload-1')
  send(one)
  await settle()
  two.changeFiles(two.filesKey(DRAFT), list => [...list, { ...file('upload-1'), key: 'upload-2', state: 'ready', progress: 0 }])
  assert.deepEqual(await reloaded(browser), ['upload-1 ready'])
})

test('a form that sends only some of its files names only those to the other tab', async () => {
  const { one, two, settle } = await bothShow('sent')
  attach(two, 'mine')
  attach(one, 'mine')
  await settle()
  one.clearFiles(one.filesKey(DRAFT), files(one), [file('sent')])
  await settle()
  assert.deepEqual([shown(one), shown(two)], [[], ['mine ready']])
})

test('a tab that starts before a removal is stored asks for it', async () => {
  for (const ms of [0, 100, 200, 290]) {
    const { browser, one, settle } = await bothShow('gone')
    remove(one, 'gone')
    await browser.clock.run(ms)
    const three = await open(browser)
    assert.deepEqual(shown(three), [], `${ms} ms`)
    attach(three, 'new')
    await settle()
    assert.deepEqual(await reloaded(browser), ['new ready'], `${ms} ms`)
  }
})

test('a tab that slept hears what was sent before it attaches', async () => {
  const { browser, one, two, settle } = await bothShow('sent')
  two.page.freeze(true)
  send(one)
  await settle()
  one.page.close()
  two.page.freeze(false)
  await settle()
  attach(two, 'new')
  assert.deepEqual(await reloaded(browser), ['new ready'])
})

test('a removal in one account takes nothing from another account', async () => {
  const browser = new Browser()
  const answer = browser.answer.bind(browser)
  browser.answer = (path, method, body, page) => {
    const said = answer(path, method, body, page)
    if (path === '/auth/session' && said.status === 200 && browser.account === 'acct_2') (said.body as { workspace: { slug: string } }).workspace.slug = 'other-law'
    return said
  }
  const one = await open(browser)
  attach(one, 'report')
  await browser.clock.run(SETTLED)
  browser.signInAgain('acct_2')
  const other = await open(browser)
  attach(other, 'report')
  await browser.clock.run(SETTLED)
  remove(one, 'report')
  await browser.clock.run(SETTLED)
  assert.deepEqual([shown(one), shown(other)], [[], ['report ready']])
})

test('a list kept by the version before reads the same, and what is stored is still a list it can read', async () => {
  const browser = new Browser()
  const kept = [{ key: 'upload-1', state: 'ready', ...file('old.csv') }, { key: 'upload-2', name: 'cut.csv', state: 'uploading' }]
  const at = `legan.drafts.one.acct_1.composerDrafts.${DRAFT}:files:unsent`
  browser.storage.set(at, JSON.stringify({ composerDrafts: { [`${DRAFT}:files:unsent`]: JSON.stringify(kept) } }))
  const { all: [one], settle } = await tabs(1, browser)
  assert.deepEqual(shown(one!), ['cut.csv failed', 'old.csv ready'])
  remove(one!, 'upload-2')
  await settle()
  assert.equal(browser.storage.get(at), JSON.stringify({ composerDrafts: { [`${DRAFT}:files:unsent`]: JSON.stringify([kept[0]]) } }))
  send(one!)
  await settle()
  assert.deepEqual([...browser.storage].filter(([key]) => key.startsWith('legan.drafts.')), [])
})

test('beside a tab of the version before, a fresh attachment keeps only its own change', async () => {
  const { browser, one, two, settle } = await bothShow('sent')
  one.store.update(s => { const { [`${DRAFT}:files:unsent`]: _sent, ...rest } = s.composerDrafts; return { composerDrafts: rest } })
  await settle()
  assert.doesNotMatch(browser.texts(), /sent/)
  attach(two, 'new')
  assert.deepEqual(await reloaded(browser), ['new ready'])
})

test('logging out leaves nothing of the files on the device, and another account never sees them', async () => {
  const { browser, all: [one, two], settle } = await tabs()
  attach(one!, 'secret')
  await settle()
  two!.page.freeze(true)
  void one!.page.logOut()
  await settle()
  one!.page.lose()
  await settle()
  assert.deepEqual([one!.page.path, browser.left()], ['/logout', []])
  browser.signInAgain('acct_2')
  const other = await open(browser)
  two!.page.freeze(false)
  await settle()
  assert.deepEqual(shown(other), [])
  attach(other, 'theirs')
  await settle()
  assert.deepEqual([browser.left(), browser.texts().includes('secret'), browser.texts().includes('theirs')], [[], false, true])
})

test('a tab that slept through a logout writes no given-up file back for the next session', async () => {
  const { browser, all: [one, two], settle } = await tabs()
  attach(one!, 'given up')
  await settle()
  two!.page.freeze(true)
  attach(one!, 'given up too')
  void one!.page.logOut()
  await settle()
  one!.page.lose()
  await settle()
  browser.signInAgain()
  const again = await open(browser)
  two!.page.freeze(false)
  await settle()
  assert.deepEqual([shown(again), browser.texts().includes('given up')], [[], false])
})

for (const gap of [0, 301, SETTLED]) test(`attachments made ${gap} ms apart survive a reload in either order`, async () => {
  for (const reverse of [false, true]) {
    const { browser, all, settle } = await tabs()
    const [first, second] = reverse ? all.reverse() : all
    attach(first!, 'a')
    await browser.clock.run(gap)
    attach(second!, 'b')
    await settle()
    assert.deepEqual(await reloaded(browser), ['a ready', 'b ready'])
  }
})

test('the remove button removes a ready file while a storage event is on its way', async () => {
  const { browser, one, two, settle } = await bothShow('gone')
  const fire = one.page.fire.bind(one.page)
  one.page.fire = (type, event) => type === 'storage' ? void one.page.soon(() => fire(type, event), 5) : fire(type, event)
  attach(two, 'new')
  await browser.clock.run(303)
  picker(two).remove('gone')
  await settle()
  assert.deepEqual([shown(one), await reloaded(browser)], [[], ['new ready']])
})

test('a completed upload stays with its tab when another clears the unfinished copy', async () => {
  const { browser, all: [one], settle } = await tabs(1)
  start(one!, 'slow')
  await settle()
  const two = await open(browser)
  finish(one!, 'slow')
  await settle()
  const uploads = picker(two)
  assert.deepEqual(uploads.ready, [])
  uploads.clear()
  await settle()
  assert.deepEqual(await reloaded(browser), ['slow ready'])
})

test('a later change to file details respects a removal even without a message', async () => {
  const { browser, one, two, settle } = await bothShow('gone')
  two.page.mute()
  remove(one, 'gone')
  await settle()
  one.page.close()
  await settle()
  two.changeFiles(two.filesKey(DRAFT), list => list.map(f => ({ ...f, text: 'ok', lineCount: 42 })))
  await settle()
  assert.deepEqual(await reloaded(browser), [])
})

test('moving a new issue leaves an upload with the tab that started it', async () => {
  const { browser, all: [one], settle } = await tabs(1)
  start(one!, 'slow', 'issue:eng')
  await settle()
  const two = await open(browser)
  attach(two, 'new', 'issue:eng')
  picker(two, 'issue:eng').moveTo('issue:ops')
  await settle()
  finish(one!, 'slow', 'issue:eng')
  await settle()
  const after = await open(browser)
  assert.deepEqual([shown(after, 'issue:eng'), shown(after, 'issue:ops')], [['slow ready'], ['new ready']])
})

test('sending a comment preserves a file attached separately in the other tab', async () => {
  const { browser, one, two, settle } = await bothShow('sent')
  attach(two, 'other')
  await settle()
  send(one)
  await settle()
  assert.deepEqual(await reloaded(browser), ['other ready'])
})

for (const action of ['send', 'remove']) test(`the last copy of a file stays gone after a ${action}`, async () => {
  const { browser, one, two, settle } = await bothShow('report', 'issue:eng')
  two.page.mute()
  picker(one, 'issue:eng').moveTo('issue:ops')
  await settle()
  if (action === 'send') send(one, 'issue:ops')
  else remove(one, 'report', 'issue:ops')
  await settle()
  picker(two, 'issue:eng').moveTo('issue:ops')
  await settle()
  assert.deepEqual(await reloaded(browser, 'issue:ops'), [])
})

test('a file put back after a failed send stays when the other tab attaches a file', async () => {
  const { browser, all: [one], settle } = await tabs(1)
  one!.putBackFiles(DRAFT, [file('report')])
  await settle()
  const two = await open(browser)
  send(one!)
  await settle()
  one!.putBackFiles(DRAFT, [file('report')])
  await settle()
  attach(two, 'new')
  await settle()
  assert.deepEqual(await reloaded(browser), ['new ready', 'report ready'])
})

test('two moves to one team respect a send before the second move is saved', async () => {
  const { browser, one, two, settle } = await bothShow('report', 'issue:eng')
  picker(one, 'issue:eng').moveTo('issue:ops')
  await settle()
  picker(two, 'issue:eng').moveTo('issue:ops')
  send(one, 'issue:ops')
  await settle()
  assert.deepEqual(await reloaded(browser, 'issue:ops'), [])
})

for (const action of ['clear', 'move', 'dismiss']) test(`the upload stays with its owner during another tab’s ${action}`, async () => {
  const { browser, all: [one], settle } = await tabs(1)
  start(one!, 'slow', 'issue:eng')
  await settle()
  const two = await open(browser)
  const uploads = picker(two, 'issue:eng')
  if (action === 'move') uploads.moveTo('issue:ops')
  else if (action === 'clear') uploads.clear()
  else uploads.remove('slow')
  await settle()
  const third = await open(browser)
  assert.deepEqual([shown(one!, 'issue:eng'), shown(two, 'issue:eng'), shown(third, 'issue:eng'), shown(third, 'issue:ops')], [['slow uploading'], [], action === 'dismiss' ? [] : ['slow failed'], []])
  finish(one!, 'slow', 'issue:eng')
  await settle()
  assert.deepEqual([shown(one!, 'issue:eng'), await reloaded(browser, 'issue:eng')], [['slow ready'], ['slow ready']])
})

for (const action of ['send', 'remove']) test(`a saved file can move from eng to ops after a ${action} in ops`, async () => {
  const { browser, one, two, settle } = await bothShow('report', 'issue:eng')
  two.page.mute()
  two.page.freeze(true)
  attach(one, 'report', 'issue:ops')
  await settle()
  if (action === 'send') send(one, 'issue:ops')
  else remove(one, 'report', 'issue:ops')
  await settle()
  one.page.close()
  two.page.freeze(false)
  picker(two, 'issue:eng').moveTo('issue:ops')
  await settle()
  two.page.close()
  const later = await open(browser)
  assert.deepEqual([shown(later, 'issue:eng'), shown(later, 'issue:ops')], [[], ['report ready']])
})

test('dismissing an unfinished upload after the owner closed lasts across reloads', async () => {
  const { browser, all: [one], settle } = await tabs(1)
  start(one!, 'slow')
  await settle()
  one!.page.close()
  const other = await open(browser)
  assert.deepEqual(shown(other), ['slow failed'])
  picker(other).remove('slow')
  await settle()
  assert.deepEqual(await reloaded(browser), [])
})

for (const back of ['one', 'two'] as const) test(`a new issue keeps its file when tab ${back} moves it back after both changed teams`, async () => {
  const pair = await bothShow('report', 'issue:eng')
  const { browser, one, two, settle } = pair
  for (let trip = 0; trip < 3; trip++) {
    for (const tab of [one, two]) {
      picker(tab, 'issue:eng').moveTo('issue:ops')
      await settle()
    }
    for (const tab of [pair[back], back === 'one' ? two : one]) {
      picker(tab, 'issue:ops').moveTo('issue:eng')
      await settle()
      const later = await open(browser)
      assert.deepEqual([shown(later, 'issue:eng'), shown(later, 'issue:ops')], [['report ready'], []])
      later.page.close()
    }
  }
})

for (const from of ['issue:ops', 'issue:hr'] as const) test(`two tabs moving to different teams keep both copies and removing from ${from} leaves the other usable`, async () => {
  const { browser, one, two, settle } = await bothShow('report', 'issue:eng')
  picker(one, 'issue:eng').moveTo('issue:ops')
  await settle()
  picker(two, 'issue:eng').moveTo('issue:hr')
  await settle()
  const later = await open(browser)
  assert.deepEqual([shown(later, 'issue:eng'), shown(later, 'issue:ops'), shown(later, 'issue:hr')], [[], ['report ready'], ['report ready']])
  const stays = from === 'issue:ops' ? 'issue:hr' : 'issue:ops'
  picker(from === 'issue:ops' ? one : two, from).remove('report')
  await settle()
  assert.deepEqual([shown(later, from), picker(later, stays).ready], [[], [file('report')]])
  const again = await open(browser)
  assert.deepEqual([shown(again, from), picker(again, stays).ready], [[], [file('report')]])
})

for (const to of ['issue:eng', 'issue:ops'] as const) for (const action of ['send', 'remove']) test(`after a ${action} in ops, the file in hr can move back to ${to}`, async () => {
  const { browser, one, two, settle } = await bothShow('report', 'issue:eng')
  picker(one, 'issue:eng').moveTo('issue:ops')
  await settle()
  picker(two, 'issue:eng').moveTo('issue:hr')
  await settle()
  const ops = picker(one, 'issue:ops')
  if (action === 'send') ops.clear(ops.ready)
  else ops.remove('report')
  await settle()
  const hr = picker(two, 'issue:hr')
  assert.deepEqual(hr.ready, [file('report')])
  hr.moveTo(to)
  assert.deepEqual(picker(two, to).ready, [file('report')])
  await browser.clock.run(400)
  const later = await open(browser)
  assert.deepEqual(shown(later, to), ['report ready'])
  attach(two, 'extra', to)
  await settle()
  assert.deepEqual(await reloaded(browser, to), ['extra ready', 'report ready'])
})

test('a new attachment saves with the chosen team', async () => {
  const browser = new Browser()
  const tab = await open(browser)
  attach(tab, 'report', 'issue:hr')
  picker(tab, 'issue:hr').moveTo('issue:eng')
  picker(tab, 'issue:eng').moveTo('issue:ops')
  await browser.clock.run(SETTLED)
  assert.deepEqual(await reloaded(browser, 'issue:ops'), ['report ready'])
})

test('a cut-off file moved with a follow-up is named in the running chat alone, also after a reload, until it is removed', async () => {
  const { browser, all: [one], settle } = await tabs(1)
  start(one!, 'slow', 'work')
  await settle()
  one!.page.close()
  const two = await open(browser)
  picker(two, 'work').moveTo('session:ses-1', { unfinished: true })
  assert.deepEqual([shown(two, 'work'), shown(two, 'session:ses-1')], [[], ['slow failed']])
  await settle()
  two.page.close()
  const later = await open(browser)
  assert.deepEqual([shown(later, 'work'), shown(later, 'session:ses-1')], [[], ['slow failed']])
  const [cut] = files(later, 'session:ses-1')
  picker(later, 'session:ses-1').remove(cut!.key)
  await settle()
  assert.deepEqual(await reloaded(browser, 'session:ses-1'), [])
})

test('a file still uploading in another tab lands there when a follow-up takes its name to a running chat', async () => {
  const { browser, all: [one], settle } = await tabs(1)
  start(one!, 'slow', 'work')
  await settle()
  const two = await open(browser)
  picker(two, 'work').moveTo('session:ses-1', { unfinished: true })
  await settle()
  const third = await open(browser)
  assert.deepEqual([shown(one!, 'work'), shown(third, 'session:ses-1')], [['slow uploading'], ['slow failed']])
  finish(one!, 'slow', 'work')
  await settle()
  assert.deepEqual([shown(one!, 'work'), await reloaded(browser, 'work')], [['slow ready'], ['slow ready']])
})
