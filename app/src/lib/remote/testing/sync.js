const STRICT = { documents: ['body', 'slides'] }
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

export function standInSync({ account = { id: 'acct_story', email: 'mai@example.test' }, workspace = { name: 'Kestrel Co', slug: 'kestrel' }, records = [] } = {}) {
  const rows = new Map()
  const done = new Map()
  const answers = new Map()
  const log = []
  const sources = new Set()
  const versions = []
  const saves = []
  let seq = 0

  for (const r of records) rows.set(`${r.collection}/${r.id}`, { data: r.data, rev: 1, deleted: false })

  function apply(m) {
    const k = `${m.collection}/${m.id}`
    const row = rows.get(k)
    const rev = row?.rev ?? 0
    const live = row && !row.deleted
    const record = () => (row ? { collection: m.collection, id: m.id, ...row } : null)
    if (m.baseRev !== undefined && m.baseRev !== rev) return { status: 'conflict', record: record() }
    if (m.op === 'delete' && !live) return { status: 'refused', reason: row ? 'deleted' : 'not_found' }
    if (m.op === 'patch' && !live) return { status: 'refused', reason: row ? 'deleted' : 'not_found' }
    const data = m.op === 'delete' ? null : m.op === 'patch' ? { ...row.data, ...m.data } : m.data
    if (live && m.op !== 'delete' && m.baseRev === undefined && (STRICT[m.collection] ?? []).some(f => !same(row.data[f], data[f]))) return { status: 'conflict', record: record() }
    const next = { data, rev: rev + 1, deleted: m.op === 'delete' }
    rows.set(k, next)
    const change = { seq: ++seq, collection: m.collection, id: m.id, op: m.op, data, rev: next.rev, deleted: next.deleted, origin: 'browser', mutationId: m.mutationId }
    log.push(change)
    return { status: 'applied', seq: change.seq, record: { collection: m.collection, id: m.id, ...next } }
  }

  function mutate(mutations) {
    const results = mutations.map(m => {
      if (done.has(m.mutationId)) return { mutationId: m.mutationId, status: 'duplicate', first: done.get(m.mutationId) }
      const outcome = apply(m)
      done.set(m.mutationId, outcome)
      return { mutationId: m.mutationId, ...outcome }
    })
    for (const source of sources) source.follow()
    return results
  }

  function save(id, input) {
    saves.push({ id, baseRev: input.baseRev })
    if (answers.has(input.requestId)) return answers.get(input.requestId)
    const row = rows.get(`documents/${id}`)
    const field = 'slides' in input ? 'slides' : 'body'
    let answer
    if (!row || row.deleted) answer = { status: 'refused', reason: 'not_found' }
    else if (input.baseRev !== row.rev) {
      versions.push({ id, reason: 'conflict', rev: input.baseRev, content: input[field] })
      answer = { status: 'conflict', rev: row.rev, version: { n: versions.length } }
    } else {
      const [applied] = mutate([{ mutationId: `documents:${input.requestId}`, op: 'patch', collection: 'documents', id, baseRev: row.rev, data: { [field]: input[field], ...(input.title ? { title: input.title } : {}) } }])
      versions.push({ id, reason: 'saved', rev: applied.record.rev, content: input[field] })
      answer = { status: 'saved', rev: applied.record.rev, version: { n: versions.length } }
    }
    answers.set(input.requestId, answer)
    return answer
  }

  const real = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(String(url), location.origin).pathname
    if (!path.startsWith('/api/')) return real(url, init)
    if (path === '/api/auth/session') return json(200, { account, workspace })
    if (path === '/api/sync/snapshot') {
      const live = [...rows].filter(([, r]) => !r.deleted).map(([k, r]) => {
        const [collection, ...rest] = k.split('/')
        return { collection, id: rest.join('/'), data: r.data, rev: r.rev, deleted: false }
      })
      return json(200, { seq, records: live })
    }
    if (path === '/api/sync/mutations') return json(200, { results: mutate(JSON.parse(init.body).mutations) })
    const saving = /^\/api\/documents\/([^/]+)\/save$/.exec(path)
    if (saving) return json(200, save(decodeURIComponent(saving[1]), JSON.parse(init.body)))
    return json(404, { error: { code: 'not_found', message: 'Not in this stand-in' } })
  }

  class EventSource {
    constructor(url) {
      this.sent = Number(new URL(url, location.origin).searchParams.get('after')) || 0
      this.handlers = {}
      this.closed = false
      sources.add(this)
      queueMicrotask(() => {
        if (this.closed) return
        if (this.sent > seq) return this.emit('resync', {})
        this.follow()
        this.emit('ready', { seq })
      })
    }
    addEventListener(type, fn) {
      this.handlers[type] = fn
    }
    emit(type, data, id) {
      if (!this.closed) this.handlers[type]?.({ data: JSON.stringify(data), lastEventId: id })
    }
    follow() {
      for (const change of log) {
        if (change.seq <= this.sent) continue
        this.sent = change.seq
        queueMicrotask(() => this.emit('change', change, String(change.seq)))
      }
    }
    close() {
      this.closed = true
      sources.delete(this)
    }
  }

  const memory = new Map()
  const storage = { getItem: k => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => memory.set(k, String(v)), removeItem: k => memory.delete(k) }

  return {
    EventSource,
    storage,
    versions,
    saves,
    record: (collection, id) => rows.get(`${collection}/${id}`) ?? null,
    write: (collection, id, data) => mutate([{ mutationId: `other-${seq + 1}`, op: 'patch', collection, id, baseRev: rows.get(`${collection}/${id}`)?.rev ?? 0, data }])[0],
    restore: () => { globalThis.fetch = real },
  }
}
