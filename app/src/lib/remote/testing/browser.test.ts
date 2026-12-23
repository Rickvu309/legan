import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { setImmediate } from 'node:timers'

type Work = () => void
type Listener = (event: Record<string, unknown>) => void
type Json = Record<string, unknown>
type Typed = { token: string; kind: Kind; window: Page; committed: boolean; at: number }
type Answer = { status: number; body?: unknown } | 'cut'

export type Kind = 'document' | 'title' | 'message' | 'slide'
export type Net = (path: string, method: string, page: Page) => { before?: number; after?: number; fail?: 'refused' | 'cut' | 'answer lost' } | null

const ACCOUNT = 'acct_1'
const pages = new Map<string, object>()
Object.assign(globalThis, { leganPages: pages })
let nextPage = 0

const SHADOWED = ['document', 'location', 'history', 'navigator', 'localStorage', 'indexedDB', 'fetch', 'EventSource', 'XMLHttpRequest', 'BroadcastChannel', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'AbortSignal', 'HTMLElement', 'FocusEvent', 'Date', 'console']

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context)
    const page = /[?&]page=(\w+)/.exec(context.parentURL ?? '')?.[1]
    return page && found.url.startsWith('file:') && !found.url.includes('node_modules') && !found.url.includes('page=') ? { ...found, url: `${found.url}?page=${page}` } : found
  },
  load(url, context, next) {
    const page = /[?&]page=(\w+)/.exec(url)?.[1]
    const loaded = next(url, context)
    if (!page) return loaded
    return { ...loaded, source: `const globalThis = self.leganPages.get('${page}'), { ${SHADOWED.join(', ')} } = globalThis; ${String(loaded.source)}` }
  },
})
Object.assign(globalThis, { self: globalThis })

const settled = () => new Promise<void>(resolve => setImmediate(resolve))

export class Clock {
  now = 0
  private n = 0
  private queue: { at: number; n: number; work: Work }[] = []
  at(ms: number, work: Work): () => void {
    const item = { at: this.now + Math.max(0, ms || 0), n: this.n++, work }
    this.queue.push(item)
    this.queue.sort((a, b) => a.at - b.at || a.n - b.n)
    return () => { this.queue = this.queue.filter(x => x !== item) }
  }
  async run(ms: number, until: () => boolean = () => false): Promise<void> {
    const end = this.now + ms
    await settled()
    while (!until() && this.queue[0] && this.queue[0].at <= end) {
      const item = this.queue.shift()!
      this.now = Math.max(this.now, item.at)
      item.work()
      await settled()
      await settled()
    }
    if (!until()) this.now = end
  }
}

type Held = { name: string; mode: string; page: Page; free: Work; stolen: Work }
type Asked = { name: string; mode: string; page: Page; grant: () => Held }

class Locks {
  held: Held[] = []
  asked: Asked[] = []
  give() {
    const blocked = new Set<string>()
    for (const ask of [...this.asked]) {
      const { name, mode } = ask
      if (blocked.has(name) || this.held.some(h => h.name === name && (h.mode === 'exclusive' || mode === 'exclusive'))) {
        blocked.add(name)
        continue
      }
      this.asked.splice(this.asked.indexOf(ask), 1)
      this.held.push(ask.grant())
    }
  }
  drop(page: Page) {
    this.held = this.held.filter(h => h.page !== page)
    this.asked = this.asked.filter(a => a.page !== page)
    this.give()
  }
  of(page: Page) {
    const request = (name: string, options: { mode?: string; signal?: AbortSignal; steal?: boolean; ifAvailable?: boolean }, work: (lock: object | null) => unknown) => new Promise((resolve, reject) => {
      const mode = options.mode ?? 'exclusive'
      const grant = (): Held => {
        const mine: Held = { name, mode, page, free: () => { this.held = this.held.filter(h => h !== mine); this.give() }, stolen: () => { this.held = this.held.filter(h => h !== mine); reject(new Error('stolen')) } }
        page.soon(() => {
          Promise.resolve().then(() => work({ name })).then(resolve, reject).finally(mine.free)
        })
        return mine
      }
      if (options.steal) {
        for (const h of this.held.filter(h => h.name === name)) h.stolen()
        this.held.push(grant())
        return
      }
      const ask = { name, mode, page, grant }
      this.asked.push(ask)
      this.give()
      if (options.ifAvailable && this.asked.includes(ask)) {
        this.asked.splice(this.asked.indexOf(ask), 1)
        page.soon(() => { Promise.resolve(work(null)).then(resolve, reject) })
      }
      options.signal?.addEventListener('abort', () => {
        if (!this.asked.includes(ask)) return
        this.asked.splice(this.asked.indexOf(ask), 1)
        reject(new Error('aborted'))
        this.give()
      })
    })
    return { request, query: async () => ({ held: this.held.map(({ name }) => ({ name })) }) }
  }
}

export class Browser {
  storage = new Map<string, string>()
  copies = new Map<string, unknown>()
  locks = new Locks()
  pages: Page[] = []
  private transactions: { page: Page; begun: boolean; begin: Work }[] = []
  cookie = true
  over = false
  tags: Record<string, string> = {}
  sessionsEnded = 0
  documents = new Map<string, { data: Json; rev: number }>([['d', { data: { id: 'd', title: 'Plan', kind: 'doc', body: [] }, rev: 1 }], ['s', { data: { id: 's', title: 'Deck', kind: 'deck', slides: [] }, rev: 1 }]])
  written: string[] = []
  streams = new Set<(change: Json) => void>()
  private changed: Json[] = []
  typed: Typed[] = []
  allowed = new Set<string>()
  net: Net = () => null
  clock = new Clock()
  code: string
  constructor(code = new URL('../', import.meta.url).href) {
    this.code = code
  }
  async open(): Promise<Page> {
    const page = new Page(this, 'app')
    await page.load()
    return page
  }
  async signInPage(): Promise<Page> {
    const page = new Page(this, 'login')
    await page.load()
    return page
  }
  transact(page: Page, work: Work) {
    const one = { page, begun: false, begin: () => { page.soon(() => { work(); this.transactions.splice(this.transactions.indexOf(one), 1); this.nextTransaction() }, 2) } }
    this.transactions.push(one)
    this.nextTransaction()
  }
  nextTransaction() {
    this.transactions = this.transactions.filter(one => !one.page.closed)
    const [first] = this.transactions
    if (!first || first.begun) return
    first.begun = true
    first.begin()
  }
  saved = (token: string) => this.written.some(text => text.includes(token))
  left(): string[] {
    return [...[...this.storage.keys()].filter(key => key.startsWith('legan.drafts.') && key.includes(ACCOUNT)), ...[...this.copies.keys()].filter(key => key === ACCOUNT).map(() => 'workspace copy')]
  }
  signedInAt = 0
  account = ACCOUNT
  signInAgain(account = ACCOUNT) {
    this.account = account
    this.signedInAt = this.clock.now
    Object.assign(this, { cookie: true, over: false })
  }
  kept = (token: string) => [...this.storage].some(([key, text]) => key.startsWith('legan.drafts.') && text.includes(token))
  lost(): string[] {
    return this.typed.filter(({ token }) => !this.saved(token) && !this.allowed.has(token) && !this.kept(token)).map(({ token }) => token)
  }
  private change(id: string, mutationId: unknown) {
    const { data, rev } = this.documents.get(id)!
    const change = { seq: this.changed.length + 1, collection: 'documents', id, data, rev, deleted: false, mutationId }
    this.changed.push(change)
    for (const tell of this.streams) tell(change)
  }
  follow(after: number, tell: (change: Json) => void) {
    this.streams.add(tell)
    for (const change of this.changed.slice(after)) tell(change)
  }
  endedNew: string[] = []
  overSince = Infinity
  refused = new Set<string>()
  answer(path: string, method: string, body: Json, page: Page): Exclude<Answer, 'cut'> {
    if (path.endsWith('/slides/edit') && ((this.typed.find(({ token }) => token === body['requestId'])?.at ?? 0) >= this.overSince || page.account !== this.account)) this.refused.add(String(body['requestId']))
    if (!this.cookie || this.over) return { status: 401, body: {} }
    if (page.account && page.account !== this.account) return path === '/auth/sign-out' ? { status: 409, body: { error: { code: 'another_account' } } } : { status: 401, body: {} }
    page.account = this.account
    if (path === '/auth/session') return { status: 200, body: { account: { id: this.account, email: 'linh@example.com' }, workspace: { slug: 'linh-law', name: 'Linh Law' } } }
    if (path === '/auth/sign-out') {
      this.overSince = this.clock.now
      if (page.pressedAt < this.signedInAt) this.endedNew.push(page.id)
      this.over = true
      this.sessionsEnded++
      return { status: 204 }
    }
    if (path === '/sync/snapshot') return { status: 200, body: { seq: this.changed.length, records: [...this.documents].map(([id, { data, rev }]) => ({ collection: 'documents', id, data, rev, deleted: false })) } }
    if (path === '/sync/mutations') {
      return { status: 200, body: { results: (body['mutations'] as Json[]).map((m, i) => {
        this.written.push(JSON.stringify(m['data'] ?? ''))
        const known = this.documents.get(String(m['id']))
        const rev = (known?.rev ?? 0) + 1
        const data = m['op'] === 'patch' ? { ...known?.data, ...(m['data'] as Json) } : (m['data'] as Json)
        if (known) {
          this.documents.set(String(m['id']), { data, rev })
          this.change(String(m['id']), m['mutationId'])
        }
        return { mutationId: m['mutationId'], status: 'applied', seq: i + 1, record: { collection: m['collection'], id: m['id'], data: data ?? null, rev, deleted: m['op'] === 'delete' } }
      }) } }
    }
    const doc = /^\/documents\/([^/]+)\/(save|slides\/edit)$/.exec(path)
    if (doc) {
      this.written.push(JSON.stringify(body))
      const known = this.documents.get(doc[1]!)!
      known.rev++
      if (doc[2] === 'save') known.data = { ...known.data, body: body['body'] }
      this.change(doc[1]!, 'save')
      return { status: 200, body: { status: 'saved', rev: known.rev, version: { n: 2 } } }
    }
    throw new Error(`unexpected ${method} ${path}`)
  }
}

const placeOf = (token: string, kind: Kind) => (kind === 'message' ? `unsent/session:${token}` : `documents/${kind === 'slide' ? 's' : 'd'}`)

class Field {
  leave: Work | null = null
  blur() {}
  dispatchEvent() {
    this.leave?.()
    this.leave = null
  }
}

export class Page {
  browser: Browser
  kind: 'app' | 'login'
  id = `p${++nextPage}`
  closed = false
  openedAt: number
  frozen = false
  path: string | null = null
  readonly field = new Field()
  private waiting: Work[] = []
  private listeners = new Map<string, Set<Listener>>()
  private channels = new Set<{ name: string; onmessage: ((event: { data: unknown }) => void) | null }>()
  private remote!: typeof import('../index.ts')
  private store!: typeof import('../../store.ts')
  started = false
  private tags: Record<string, string>
  constructor(browser: Browser, kind: 'app' | 'login') {
    this.browser = browser
    this.kind = kind
    this.openedAt = browser.clock.now
    this.tags = { ...browser.tags }
    browser.pages.push(this)
  }
  hears = false
  private stale: Map<string, string> | null = null
  soon(work: Work, ms = 1, asleep = false): () => void {
    let off = false
    const go = () => {
      if (off || this.closed) return
      if (this.frozen && !asleep) this.waiting.push(go)
      else work()
    }
    const cancel = this.browser.clock.at(ms, go)
    return () => { off = true; cancel() }
  }
  fire(type: string, event: Record<string, unknown> = {}) {
    for (const fn of [...this.listeners.get(type) ?? []]) fn(event)
  }
  private window(): object {
    const { browser } = this
    const listen = { addEventListener: (type: string, fn: Listener) => { this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(fn)) }, removeEventListener: (type: string, fn: Listener) => { this.listeners.get(type)?.delete(fn) } }
    const { storage } = browser
    const told = (key: string, oldValue: string | null, newValue: string | null) => {
      if (oldValue !== newValue) for (const other of browser.pages) if (other !== this && !other.closed) other.soon(() => other.fire('storage', { key, oldValue, newValue }))
    }
    const localStorage = {
      get length() { return storage.size },
      key: (i: number) => [...storage.keys()][i] ?? null,
      getItem: (key: string) => (key.startsWith('legan.left.') ? this.stale ?? storage : storage).get(key) ?? null,
      setItem: (key: string, value: string) => { this.stale?.set(key, String(value)); const old = storage.get(key) ?? null; storage.set(key, String(value)); told(key, old, String(value)) },
      removeItem: (key: string) => { this.stale?.delete(key); const old = storage.get(key) ?? null; storage.delete(key); told(key, old, null) },
    }
    const timers = new Map<number, Work>()
    let n = 0
    const setTimeout = (work: Work, ms = 0) => { const id = ++n; timers.set(id, this.soon(() => { timers.delete(id); work() }, ms)); return id }
    const clearTimeout = (id: number) => { timers.get(id)?.(); timers.delete(id) }
    const setInterval = (work: Work, ms: number) => { const id = ++n; const again = () => { timers.set(id, this.soon(() => { again(); work() }, ms)) }; again(); return id }
    const channels = this.channels
    const soon = (work: Work, ms?: number) => this.soon(work, ms)
    const clock = browser.clock
    const RealDate = globalThis.Date
    const window: Json = {
      ...listen,
      localStorage,
      setTimeout, clearTimeout, setInterval, clearInterval: clearTimeout,
      Date: class extends RealDate { static override now() { return 1_800_000_000_000 + clock.now } },
      console: { ...console, warn() {} },
      history: { state: null, replaceState() {} },
      location: { pathname: '/linh-law', search: '', hash: '', origin: 'https://legan.test', replace: (path: string) => this.leave(path) },
      navigator: { locks: browser.locks.of(this) },
      document: { ...listen, readyState: 'complete', visibilityState: 'visible', body: null, querySelector: (selector: string) => { const content = this.tags[/name="([^"]+)"/.exec(selector)?.[1] ?? '']; return content ? { content } : null }, activeElement: this.field },
      HTMLElement: Field,
      FocusEvent: class {},
      AbortSignal: { timeout: (ms: number) => { const control = new AbortController(); setTimeout(() => control.abort(new Error('timeout')), ms); return control.signal } },
      indexedDB: this.database(),
      fetch: (url: string, init: RequestInit = {}) => this.fetch(url, init),
      EventSource: class {
        private on = new Map<string, (event: { data: string }) => void>()
        private tell = (change: Json) => { soon(() => this.say('change', change), 15) }
        constructor(url: string) {
          soon(() => {
            this.say('ready', {})
            browser.follow(Number(/after=(\d+)/.exec(url)?.[1] ?? 0), this.tell)
          }, 10)
        }
        private say(type: string, data: Json) { this.on.get(type)?.({ data: JSON.stringify(data) }) }
        addEventListener(type: string, fn: (event: { data: string }) => void) { this.on.set(type, fn) }
        close() { browser.streams.delete(this.tell) }
      },
      XMLHttpRequest: undefined,
      BroadcastChannel: class {
        name: string
        onmessage: ((event: { data: unknown }) => void) | null = null
        constructor(name: string) { this.name = name; channels.add(this) }
        postMessage(data: unknown) {
          const copy = structuredClone(data)
          for (const other of browser.pages) for (const channel of other.channels) if (channel !== (this as object) && channel.name === this.name) other.soon(() => channel.onmessage?.({ data: copy }), 1, other.hears)
        }
        close() { channels.delete(this) }
      },
    }
    return new Proxy(window, { get: (target, key) => (key in target ? target[key as string] : (globalThis as unknown as Json)[key as string]), has: () => true })
  }
  private database() {
    const { copies } = this.browser
    const request = <T>(result: T) => {
      const req: { result: T; onsuccess?: Work } = { result }
      this.soon(() => req.onsuccess?.(), 1)
      return req
    }
    const transaction = () => {
      const works: Work[] = []
      const tx: { oncomplete?: Work; objectStore(): object } = {
        objectStore: () => ({
          get: (key: string) => { const req: { result?: unknown } = {}; works.push(() => { req.result = copies.get(key) }); return req },
          put: (value: unknown, key: string) => { works.push(() => copies.set(key, value)); return {} },
          delete: (key: string) => { works.push(() => copies.delete(key)); return {} },
          clear: () => { works.push(() => copies.clear()); return {} },
          getAllKeys: () => { const req: { result: string[]; onsuccess?: Work } = { result: [] }; works.push(() => { req.result = [...copies.keys()]; req.onsuccess?.() }); return req },
        }),
      }
      this.browser.transact(this, () => { for (let i = 0; i < works.length; i++) works[i]!(); tx.oncomplete?.() })
      return tx
    }
    return { open: () => request({ transaction, close() {} }) }
  }
  private fetch(url: string, init: RequestInit): Promise<unknown> {
    const { browser } = this
    const path = url.replace(/^\/api/, '')
    const method = init.method ?? 'GET'
    const how = browser.net(path, method, this) ?? {}
    return new Promise((resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      const session = browser.signedInAt
      const reply = (answer: Answer, ms: number) => this.soon(() => {
        if (answer === 'cut') return reject(new TypeError('Failed to fetch'))
        resolve({ status: answer.status, ok: answer.status < 300, headers: new Headers(), json: async () => structuredClone(answer.body ?? {}) })
      }, ms)
      const { before = 10, after = 10, fail } = how
      if (fail === 'cut') return void reply('cut', before)
      browser.clock.at(before, () => {
        if (init.signal?.aborted || (this.closed && !init.keepalive && !this.sentBeforeClose(before))) return
        if (fail === 'refused') return void reply({ status: 503, body: {} }, after)
        const answer = session !== browser.signedInAt ? { status: path === '/auth/sign-out' ? 204 : 401, body: {} } : browser.answer(path, method, JSON.parse(String(init.body ?? '{}')) as Json, this)
        reply(fail === 'answer lost' ? 'cut' : answer, after)
      })
    })
  }
  private closedAt = 0
  private sentBeforeClose(before: number) {
    return this.browser.clock.now - before < this.closedAt - 5
  }
  async load(): Promise<void> {
    pages.set(this.id, this.window())
    const at = (file: string) => `${this.browser.code}${file}?page=${this.id}`
    if (this.kind === 'login') {
      const auth = await import(at('auth.ts')) as typeof import('../auth.ts')
      this.browser.clock.at(0, () => {
        if (this.closed) return
        void auth.createAuthApi().session()
      })
      return
    }
    this.remote = await import(at('index.ts')) as typeof import('../index.ts')
    this.store = await import(at('../store.ts')) as typeof import('../../store.ts')
    this.store.startStore([])
    void this.remote.startRemote().then(() => { this.started = true })
  }
  shows(token: string): boolean { return !this.closed && JSON.stringify(this.store.getState().composerDrafts).includes(token) }
  get leaving() { return this.closed ? null : this.store.getState().leaving ?? null }
  type(kind: Kind, token: string): boolean {
    if (this.closed || this.frozen || !this.started || this.leaving || !this.store.getState().documents?.length) return false
    const entry: Typed = { token, kind, window: this, committed: false, at: this.browser.clock.now }
    this.browser.typed.push(entry)
    const commit = (work: Work) => () => {
      if (entry.committed || this.closed) return
      entry.committed = true
      work()
    }
    const { update } = this.store
    const change = (id: string, make: (doc: Json) => Json) => update(s => ({ documents: s.documents.map(doc => (doc.id === id ? { ...doc, ...make(doc as unknown as Json) } as typeof doc : doc)) }))
    this.leaveField()
    if (kind === 'message') commit(() => update(s => ({ composerDrafts: { ...s.composerDrafts, [`session:${token}`]: token } })))()
    if (kind === 'document') {
      this.field.leave = commit(() => change('d', doc => ({ body: [...doc['body'] as string[], token] })))
      this.soon(this.field.leave, 350)
    }
    if (kind === 'title') this.field.leave = commit(() => change('d', doc => ({ title: `${String(doc['title'])} ${token}` })))
    if (kind === 'slide') this.field.leave = commit(() => this.sendSlide(token))
    return true
  }
  private unsentSlides = new Set<string>()
  private sendSlide(token: string) {
    this.unsentSlides.delete(token)
    void this.remote.api().documents.editSlide('s', { kind: 'text', node: token, was: '', text: token }, { requestId: token, keepalive: true }).catch(() => { this.unsentSlides.add(token) })
  }
  leaveField() {
    this.field.leave?.()
    this.field.leave = null
  }
  pressedAt = 0
  account = ''
  logOut(): Promise<boolean> {
    this.pressedAt = this.browser.clock.now
    this.leaveField()
    for (const token of this.unsentSlides) this.sendSlide(token)
    return this.remote.signOut()
  }
  stay() { void this.remote.signOut('stay') }
  lose() {
    const named = new Set(this.leaving?.left.map(item => `${item.collection}/${item.id}`) ?? [])
    const allow = (typed: Typed[]) => { for (const { token, kind } of typed) if (named.has('tabs/other') || named.has(placeOf(token, kind))) this.browser.allowed.add(token) }
    const before = this.browser.typed.length
    allow(this.browser.typed)
    this.browser.clock.at(1000, () => allow(this.browser.typed.slice(before)))
    void this.remote.signOut('lose')
  }
  freeze(frozen: boolean, hears = false) {
    this.hears = hears
    if (frozen && !this.frozen) this.stale = new Map(this.browser.storage)
    if (frozen && !this.frozen) this.hide()
    this.frozen = frozen
    if (frozen) return
    for (const work of this.waiting.splice(0)) work()
    this.soon(() => { this.stale = null }, 5)
  }
  hide() {
    this.leaveField()
    const document = (pages.get(this.id) as { document: { visibilityState: string } }).document
    document.visibilityState = 'hidden'
    this.fire('visibilitychange')
  }
  close(ran = true) {
    if (this.closed) return
    if (ran && !this.frozen && this.kind === 'app') {
      this.hide()
      this.fire('pagehide')
    }
    this.closed = true
    this.closedAt = this.browser.clock.now
    this.channels.clear()
    this.browser.locks.drop(this)
    this.browser.nextTransaction()
  }
  mute() { this.channels.clear() }
  say(message: Json): string {
    for (const other of this.browser.pages) if (other !== this) for (const channel of other.channels) other.soon(() => channel.onmessage?.({ data: { ...message, from: this.id } }))
    return this.id
  }
  private leave(path: string) {
    if (this.path) return
    this.path = path
    if (path === '/logout') {
      if (this.browser.cookie && this.pressedAt < this.browser.signedInAt) this.browser.endedNew.push(this.id)
      this.browser.cookie = false
    }
    this.close()
    void this.browser.signInPage()
  }
}

test('two pages of the test browser are two copies of the app on one device', async () => {
  const browser = new Browser()
  const [one, two] = [await browser.open(), await browser.open()]
  await browser.clock.run(3000)
  assert.ok(one.type('message', 'typed') && one.started && two.started)
  await browser.clock.run(400)
  assert.match(String(browser.storage.get(`legan.drafts.${ACCOUNT}`)), /typed/)
  assert.equal(browser.locks.held.length, 2)
  assert.deepEqual([one.leaving, two.leaving], [null, null])
})
