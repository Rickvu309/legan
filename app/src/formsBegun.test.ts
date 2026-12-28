import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Browser } from './lib/remote/testing/browser.test.ts'
import type { Page } from './lib/remote/testing/browser.test.ts'
import type { AppState } from './lib/store.ts'
import { draftText } from './pages/factory/testing/unsent.ts'
import { keptForm, startForm, worthKeeping } from './pages/issue/testing/unsent.ts'

const OFFICE = 'https://office.legan.test'
const FACTORY = 'https://factory.legan.test'
const KEY = 'factory:new:testCase:p'

const stateOf = (page: Page): AppState => {
  let state = {} as AppState
  page.change(now => { state = now as AppState; return {} })
  return state
}

type Form = { open(): void; type(words: string): void; choose(files: number): void }

function issueForm(page: Page, given: { title?: string } = {}): Form {
  const { form, slot } = startForm(stateOf(page).issueDrafts, { team: 'eng', ...given }, given)
  const keep = (title: string, files = 0) => page.change({ issueDrafts: keptForm(stateOf(page).issueDrafts, slot, worthKeeping({ ...form, title }, files)).drafts } as Partial<AppState>)
  return { open: () => keep(form.title), type: words => keep(words), choose: files => keep(form.title, files) }
}

function recordForm(page: Page, given = { title: '', text: '' }): Form {
  const extra = { preconditions: '', steps: [], requirement: 'req-1', criterion: null, proof: 'person', labels: ['ui'] }
  const keep = (title: string, more: object = {}) => {
    const { [KEY]: _before, ...others } = stateOf(page).composerDrafts
    const text = draftText({ ...given, title, project: 'p', requestId: 'r-1', extra: { ...extra, ...more } }, { ...given, extra })
    page.change({ composerDrafts: { ...others, ...(text && { [KEY]: text }) } } as Partial<AppState>)
  }
  return { open: () => keep(given.title), type: words => keep(words), choose: files => keep(given.title, { labels: Array.from({ length: files }, (_, i) => `label-${i}`) }) }
}

async function started(origin: string): Promise<[Browser, Page]> {
  const browser = new Browser()
  browser.tags = { 'legan-places': `task=${OFFICE} factory=${FACTORY}` }
  const page = await browser.open(origin)
  await browser.clock.run(4000)
  assert.ok(page.started)
  return [browser, page]
}

async function pressed(browser: Browser, page: Page): Promise<string[] | null> {
  await browser.clock.run(1500)
  void page.logOut()
  await browser.clock.run(8000, () => page.closed || page.leaving?.state === 'asking')
  return page.closed ? null : page.leaving!.left.map(({ collection }) => collection)
}

const USES: Record<string, [(form: Form) => void, asked: string[] | null]> = {
  'opened and left as it was': [form => form.open(), null],
  'typed in and emptied again': [form => { form.open(); form.type('Cups'); form.type(' ') }, null],
  'typed in': [form => { form.open(); form.type('Cups') }, ['started']],
  'given a choice or a file alone': [form => { form.open(); form.choose(1) }, ['started']],
  'given a choice or a file that was taken away again': [form => { form.open(); form.choose(1); form.choose(0) }, null],
}

for (const [name, origin, make] of [['new issue', OFFICE, issueForm], ['new Factory record', FACTORY, recordForm]] as const) for (const [use, [work, asked]] of Object.entries(USES)) {
  test(`the form of a ${name}, ${use}: ${asked ? 'its entry is asked about' : 'no entry and no question'}`, async () => {
    const [browser, page] = await started(origin)
    work(make(page))
    assert.equal(Object.keys(stateOf(page).issueDrafts ?? {}).length + Object.keys(stateOf(page).composerDrafts ?? {}).length, asked ? 1 : 0)
    assert.deepEqual(await pressed(browser, page), asked)
  })
}

test('a Factory form that was opened with a title and a text keeps nothing until one of them changes', () => {
  const given = { title: 'Hide void invoices', text: 'In the list.' }
  const extra = { phase: 'ph-1' }
  const draft = { ...given, project: 'p', requestId: 'r-1', extra }
  assert.equal(draftText(draft, { ...given, extra }), '')
  for (const change of [{ title: 'Hide them' }, { text: 'Everywhere.' }, { extra: { phase: 'ph-2' } }]) assert.notEqual(draftText({ ...draft, ...change }, { ...given, extra }), '')
})
