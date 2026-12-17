import { readFileSync, existsSync } from 'node:fs'
import { createApi, newRequestId } from '../src/lib/remote/api.js'
import { followRun } from '../src/lib/remote/follow.js'

const SERVER = process.env.LEGAN_SERVER || 'http://127.0.0.1:8787'
const ORIGIN = process.env.LEGAN_SITE_ORIGIN || 'http://localhost:8788'
const MAIL = process.env.LEGAN_MAIL_LOG || '/tmp/legan-mail.jsonl'
const email = `client-${Date.now().toString(36)}@example.com`
const say = (...a) => console.log(...a)
let cookie = ''

const browserFetch = async (url, init = {}) => {
  const headers = new Headers(init.headers)
  headers.set('origin', ORIGIN)
  if (cookie) headers.set('cookie', cookie)
  const res = await fetch(new URL(url, SERVER), { ...init, headers })
  const set = res.headers.getSetCookie?.() ?? []
  for (const c of set) if (!/Max-Age=0/i.test(c)) cookie = c.split(';')[0]
  return res
}

class NodeXhr {
  constructor() {
    this.upload = {}
    this.headers = {}
  }
  open(method, url) {
    this.method = method
    this.url = url
  }
  setRequestHeader(n, v) {
    this.headers[n] = v
  }
  send(form) {
    browserFetch(this.url, { method: this.method, headers: this.headers, body: form })
      .then(async res => {
        const size = form.get('file').size
        this.upload.onprogress?.({ lengthComputable: true, loaded: size, total: size })
        this.status = res.status
        this.responseText = await res.text()
        this.onload()
      })
      .catch(() => this.onerror())
  }
  abort() {}
}

const lines = () => (existsSync(MAIL) ? readFileSync(MAIL, 'utf8').trim().split('\n').filter(Boolean) : [])
const before = lines().length
await browserFetch('/api/auth/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) })
let code = null
for (let i = 0; i < 50 && !code; i++) {
  for (const l of lines().slice(before)) {
    const m = JSON.parse(l)
    if (JSON.stringify(m.to).includes(email)) code = String(m.text || m.html).match(/\b(\d{6})\b/)?.[1]
  }
  if (!code) await new Promise(r => setTimeout(r, 100))
}
const verified = await browserFetch('/api/auth/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, code }) })
say('signed in:', verified.status)

let signedOut = 0
const api = createApi({ fetch: browserFetch, XMLHttpRequest: NodeXhr, onSignedOut: () => signedOut++ })

const text = 'Launch brief\nShip on Friday.\nInvite the press.\n'
const progress = []
const ref = await api.files.upload(new Blob([text], { type: 'text/plain' }), { name: 'brief.txt', idempotencyKey: 'live-upload-1', onProgress: p => progress.push(`${p.loaded}/${p.total}`) })
say('upload:', JSON.stringify({ kind: ref.kind, size: ref.size, text: ref.text, progress }))
const again = await api.files.upload(new Blob([text], { type: 'text/plain' }), { name: 'brief.txt', idempotencyKey: 'live-upload-1' })
say('same key again gives the same file:', again.id === ref.id)
const lines2 = await api.files.text(ref.id)
say('text back:', JSON.stringify(lines2.lines.map(l => l.text)), 'matches:', lines2.lines.map(l => l.text).join('\n') === text.trim())
const download = await browserFetch(api.files.downloadUrl(ref.id))
say('download:', download.status, download.headers.get('content-type'), (await download.text()) === text)
const empty = await api.files.upload(new Blob([]), { name: 'empty.txt' }).catch(e => e)
say('empty file refusal:', empty.code, empty.status)
const missing = await api.files.text('file_01AAAAAAAAAAAAAAAAAAAAAAAA').catch(e => e)
say('missing file:', missing.code, missing.status)

const pairing = await api.machines.pairingCode()
say('pairing code made:', typeof pairing.code === 'string' && pairing.code.length > 0, 'expires', pairing.expiresAt)
say('computers:', JSON.stringify(await api.machines.list()))
const noMachine = await api.machines.remove('mach_01AAAAAAAAAAAAAAAAAAAAAAAA').catch(e => e)
say('remove unknown computer:', noMachine.code, noMachine.status)

const action = { requestId: newRequestId(), sessionId: 'sess-live-1', agent: 'claude', message: 'Summarize the brief', title: 'Summary', files: [{ fileId: ref.id }] }
const run = await api.runs.start(action)
const retry = await api.runs.start(action)
say('run:', run.state, '|', run.queuedReason, '| retry with the same requestId gives the same run:', retry.id === run.id)
const busy = await api.runs.start({ ...action, requestId: newRequestId() }).catch(e => e)
say('second live run in the session:', busy.code ?? `started ${busy.state}`, busy.status ?? '')
const fetched = await api.runs.get(run.id)
say('get:', fetched.state, fetched.lastSeq)
const page = await api.runs.events(run.id, 0)
say('events:', JSON.stringify(page))
const seen = []
const follower = followRun({ api, runId: run.id, onEvents: list => seen.push(list.length) })
follower.update({ id: run.id, events: fetched.lastSeq })
await follower.idle()
say('follower events:', follower.events().length)
const stopped = await api.runs.stop(run.id)
say('stop:', stopped.state)
const rerun = await api.runs.rerun(run.id, { requestId: newRequestId() })
say('rerun:', rerun.state, rerun.id !== run.id)
await api.runs.stop(rerun.id)
const answerWhenNotAsked = await api.runs.answer(rerun.id, { requestId: newRequestId(), text: 'yes' }).catch(e => e)
say('answer a run that asked nothing:', answerWhenNotAsked.code, answerWhenNotAsked.status)

const body = [{ type: 'h', id: 'h1', text: 'Launch' }, { type: 'p', id: 'p1', text: 'Ship on Friday.' }]
const put = await browserFetch('/api/sync/mutations', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mutations: [{ mutationId: 'live-doc-1', op: 'put', collection: 'documents', id: 'doc-live', baseRev: 0, data: { id: 'doc-live', title: 'Launch', body } }] }) })
const created = (await put.json()).results[0]
say('document created by sync:', created.status, 'rev', created.record.rev)
const base = created.record.rev
const tabA = await api.documents.save('doc-live', { requestId: newRequestId(), baseRev: base, body: [...body, { type: 'p', id: 'p2', text: 'Tab A.' }] })
const tabB = await api.documents.save('doc-live', { requestId: newRequestId(), baseRev: base, body: [...body, { type: 'p', id: 'p3', text: 'Tab B.' }] })
say('save twice from the same base:', tabA.status, tabA.rev, 'v' + tabA.version.n, '|', tabB.status, tabB.rev, 'v' + tabB.version.n, tabB.version.reason)
const versions = await api.documents.versions('doc-live')
say('versions:', JSON.stringify(versions.map(v => [v.n, v.reason, v.applied])))
const one = await api.documents.version('doc-live', tabB.version.n)
say('the conflict version keeps tab B text:', JSON.stringify(one).includes('Tab B.'))
const restored = await api.documents.restore('doc-live', tabB.version.n, { requestId: newRequestId() })
say('restore:', restored.status, restored.rev, restored.version.reason, restored.version.restoredFrom)
const exported = await browserFetch(api.documents.exportUrl('doc-live'))
const bytes = new Uint8Array(await exported.arrayBuffer())
say('export:', exported.status, exported.headers.get('content-type'), bytes.length, 'bytes, zip magic PK\\x03\\x04:', bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4)
const asked = await api.documents.ask('doc-live', { requestId: newRequestId(), sessionId: 'sess-live-doc', message: 'Tighten it', agent: 'claude' })
say('ask:', asked.state, '|', asked.queuedReason)
await api.runs.stop(asked.id)
const otherDoc = await api.documents.versions('doc-nobody').catch(e => e)
say('unknown document:', otherDoc.code, otherDoc.status)

say('channels:', JSON.stringify(await api.channels.state()))
const sender = await api.channels.addSender('helper@example.com').catch(e => e)
say('add sender:', sender.code ? `${sender.code} ${sender.status}` : JSON.stringify(sender))
const bot = await api.channels.connectTelegram('123456:not-a-real-token-for-this-check').catch(e => e)
say('telegram connect with a fake token:', bot.code ? `${bot.code} ${bot.status}` : 'connected')

await browserFetch('/api/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
const after = await api.machines.list().catch(e => e)
say('after sign-out:', after.code, after.status, 'onSignedOut calls:', signedOut)
await api.channels.state().catch(() => {})
say('second 401 does not redirect twice:', signedOut)
const down = await createApi({ fetch: () => fetch('http://127.0.0.1:1/api/machines') }).machines.list().catch(e => e)
say('server unreachable:', down.code, down.status)
