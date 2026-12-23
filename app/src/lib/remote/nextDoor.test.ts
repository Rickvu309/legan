import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Browser } from './testing/browser.test.ts'
import type { Page } from './testing/browser.test.ts'

const TASK = 'https://task.legan.test'
const FACTORY = 'https://factory.legan.test'
const APPS = { [TASK]: 'task', [FACTORY]: 'factory' } as const
type Origin = keyof typeof APPS
const KEY = 'legan.drafts.acct_1'
const MARK = 'legan.left.acct_1'
const TEXT: Record<string, string> = { [TASK]: 'comment:ENG-1', [FACTORY]: 'factory:comment:requirement:r-1' }
const PAIRS: [Origin, Origin][] = [[TASK, FACTORY], [FACTORY, TASK]]

function split(): Browser {
  const browser = new Browser()
  browser.tags = { 'legan-places': `factory=${FACTORY} task=${TASK}` }
  return browser
}

async function open(browser: Browser, ...origins: string[]): Promise<Page[]> {
  const pages = []
  for (const origin of origins) pages.push(await browser.open(origin))
  await browser.clock.run(4000)
  assert.ok(pages.every(page => page.started))
  return pages
}

const put = (browser: Browser, origin: string, text: string, key = TEXT[origin]!) => browser.at(origin).storage.set(KEY, JSON.stringify({ composerDrafts: { [key]: text } }))
const textsAt = (browser: Browser, origin: string) => JSON.parse(browser.at(origin).storage.get(KEY) ?? '{}').composerDrafts ?? {}
const named = (page: Page) => page.leaving?.left.map(({ collection, id, app }) => [collection, id, app])

for (const [here, there] of PAIRS) {
  const [mine, theirs] = [APPS[here], APPS[there]]

  test(`logging out of ${mine} takes the open tab of ${theirs} along and leaves nothing at either address`, async () => {
    const browser = split()
    const [a, b] = await open(browser, here, there) as [Page, Page]
    void a.logOut()
    await browser.clock.run(400)
    await browser.clock.run(3000)
    assert.deepEqual([a.path, b.path, browser.left(here), browser.left(there), browser.sessionsEnded], ['/logout', '/login', [], [], 1])
  })

  for (const isOpen of [true, false]) test(`text in ${theirs}, ${isOpen ? 'open' : 'not open'}, is in the question of ${mine}: stay keeps it, lose deletes it`, async () => {
    const browser = split()
    put(browser, there, 'Unsent')
    const [a, b] = await open(browser, here, ...(isOpen ? [there] : [])) as [Page, Page | undefined]
    for (const answer of ['stay', 'lose'] as const) {
      const done = a.logOut()
      await browser.clock.run(1500)
      assert.deepEqual([a.leaving?.state, named(a)], ['asking', [['unsent', TEXT[there], theirs]]], answer)
      a[answer]()
      await browser.clock.run(2500)
      assert.equal(await done, answer === 'lose')
      if (answer === 'lose') break
      assert.deepEqual([a.closed, a.leaving, b?.leaving ?? null, textsAt(browser, there), browser.at(there).storage.has(MARK)], [false, null, null, { [TEXT[there]!]: 'Unsent' }, false])
    }
    assert.deepEqual([a.path, b?.path, browser.left(here), browser.left(there)], ['/logout', isOpen ? '/login' : undefined, [], []])
  })
}
