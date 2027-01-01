import test from 'node:test'
import assert from 'node:assert/strict'

let url = new URL('https://legan.app/kestrelco/inbox#/projects?tab=all')
const pushed: string[] = []
type Handler = (event: unknown) => void
const handlers: Record<string, Handler[]> = {}
globalThis.location = ({
  get href() { return url.href },
  get origin() { return url.origin },
  get pathname() { return url.pathname },
  get search() { return url.search },
  get hash() { return url.hash },
}) as unknown as Location
globalThis.history = ({
  state: null,
  pushState(_state: unknown, _title: string, to: string) { url = new URL(to, url); pushed.push(url.pathname + url.search) },
  replaceState(_state: unknown, _title: string, to: string) { url = new URL(to, url) },
}) as unknown as History
globalThis.addEventListener = ((type: string, fn: Handler) => (handlers[type] ??= []).push(fn)) as typeof globalThis.addEventListener
const fire = (type: string, event: unknown): void => handlers[type]?.forEach(fn => fn(event))
const here = () => url.pathname + url.search + url.hash

const { update } = await import('./store.ts')
const { getRoute, hrefTo, navigate, onRoute, routeByPath } = await import('./router.ts')

function click(href: string, extra: Record<string, unknown> = {}): boolean {
  const anchor = { href: new URL(href, url).href, target: '', hasAttribute: () => false, getAttribute: () => href }
  const event = { button: 0, defaultPrevented: false, target: { closest: () => anchor }, preventDefault() { this.defaultPrevented = true }, ...extra }
  fire('click', event)
  return event.defaultPrevented
}

let slug = 'kestrelco'

test('before a workspace is known, routes live in the hash', () => {
  assert.equal(hrefTo('/issues'), '#/issues')
  assert.equal(getRoute().path, '/projects')
})

test('an old #/ address moves to a path under the workspace', () => {
  routeByPath(() => slug)
  assert.equal(here(), '/kestrelco/projects?tab=all')
  assert.deepEqual(getRoute(), { path: '/projects', query: { tab: 'all' }, raw: '/projects?tab=all' })
})

test('links and navigation use /<workspace>/<path>', () => {
  assert.equal(hrefTo('/issue/ADV-12'), '/kestrelco/issue/ADV-12')
  let heard = 0
  const stop = onRoute(() => heard++)
  navigate('/issue/ADV-12')
  stop()
  assert.equal(here(), '/kestrelco/issue/ADV-12')
  assert.equal(getRoute().path, '/issue/ADV-12')
  assert.equal(heard, 1)
  navigate('/issue/ADV-12')
  assert.deepEqual(pushed, ['/kestrelco/issue/ADV-12'])
  navigate('/issues?tab=created', { replace: true })
  assert.deepEqual(pushed, ['/kestrelco/issue/ADV-12'])
  assert.deepEqual(getRoute().query, { tab: 'created' })
})

test('back and forward follow the address', () => {
  url = new URL('/kestrelco/projects', url)
  fire('popstate', {})
  assert.equal(getRoute().path, '/projects')
  url = new URL('/kestrelco/projects#/inbox', url)
  fire('hashchange', {})
  assert.equal(here(), '/kestrelco/inbox')
  assert.equal(getRoute().path, '/inbox')
})

test('a plain click on a workspace link stays in the app; other clicks are the browser’s', () => {
  assert.equal(click('/kestrelco/team/mkt/issues?view=board'), true)
  assert.equal(here(), '/kestrelco/team/mkt/issues?view=board')
  for (const extra of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }, { defaultPrevented: true }]) {
    assert.equal(click('/kestrelco/projects', extra), extra.defaultPrevented ?? false, JSON.stringify(extra))
  }
  assert.equal(click('/someone-else/projects'), false)
  assert.equal(click('/kestrelcox/projects'), false)
  assert.equal(click('#/projects'), false)
  assert.equal(click('https://example.com/kestrelco/projects'), false)
  assert.equal(here(), '/kestrelco/team/mkt/issues?view=board')
})

test('a new workspace slug redraws links without moving the route', () => {
  let heard = 0
  const stop = onRoute(() => heard++)
  slug = 'minh-law'
  update({})
  stop()
  assert.equal(heard, 1)
  assert.equal(hrefTo('/projects'), '/minh-law/projects')
  assert.equal(getRoute().path, '/team/mkt/issues')
})

test('old addresses lead to where each page is now, as links, as pages opened and as old links', () => {
  for (const [from, to] of [
    ['/settings/members', '/members'], ['/settings/members?invite=1', '/members?invite=1'], ['/settings/members/p-ana', '/person/p-ana'],
    ['/settings/teams', '/teams'], ['/settings/teams/mkt', '/settings/teams/mkt'], ['/settings/workspace', '/settings/workspace'],
    ['/settings/connections/email?from=mail', '/bot/email?from=mail'], ['/settings/connections/telegram', '/bot/telegram'], ['/settings/connections/gmail', '/settings/connections/gmail'],
    ['/settings/computer', '/router'], ['/settings/agents/computer', '/router'], ['/settings/computer/studio', '/router/computer/studio'], ['/settings/computer/a%2Fb', '/router/computer/a%2Fb'], ['/settings/agents', '/settings/agents'],
    ['/members', '/members'], ['/teams', '/teams'],
  ]) assert.equal(hrefTo(from!), '/minh-law' + to, from)
  navigate('/settings/members/p-ana')
  assert.equal(here(), '/minh-law/person/p-ana')
  url = new URL('/minh-law/settings/teams', url)
  fire('popstate', {})
  assert.equal(here(), '/minh-law/teams')
  assert.equal(getRoute().path, '/teams')
  url = new URL('/minh-law/settings/connections/email?from=mail#held', url)
  fire('popstate', {})
  assert.equal(here(), '/minh-law/bot/email?from=mail#held')
  url = new URL('/minh-law/issues#/settings/members', url)
  fire('hashchange', {})
  assert.equal(here(), '/minh-law/members')
})

test('legacy /workbench routes canonicalize to /work while keeping ids and queries', () => {
  assert.equal(hrefTo('/workbench'), '/minh-law/work')
  assert.equal(hrefTo('/workbench/'), '/minh-law/work')
  assert.equal(hrefTo('/workbench/ses-1?pane=doc-a'), '/minh-law/work/ses-1?pane=doc-a')
  assert.equal(hrefTo('/workspace'), '/minh-law/workspace')
  assert.equal(hrefTo('/work-order/WO-1'), '/minh-law/work-order/WO-1')
  navigate('/workbench/ses-1?pane=doc-a')
  assert.equal(here(), '/minh-law/work/ses-1?pane=doc-a')
  assert.deepEqual(getRoute(), { path: '/work/ses-1', query: { pane: 'doc-a' }, raw: '/work/ses-1?pane=doc-a' })
  url = new URL('/minh-law/workbench?issue=ADV-1', url)
  fire('popstate', {})
  assert.equal(here(), '/minh-law/work?issue=ADV-1')
  assert.deepEqual(getRoute(), { path: '/work', query: { issue: 'ADV-1' }, raw: '/work?issue=ADV-1' })
  url = new URL('/minh-law/issues#/workbench/ses-2', url)
  fire('hashchange', {})
  assert.equal(here(), '/minh-law/work/ses-2')
  assert.equal(getRoute().path, '/work/ses-2')
})
