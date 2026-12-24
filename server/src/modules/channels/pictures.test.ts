import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import JSZip from 'jszip'
import type { RunSpec } from '../machines/index.ts'
import { an, history, onTelegram, settleAll } from './testing/chatting.ts'
import { postUpdate, privateMessage, runner, sendEmail, setup, signIn } from './testing/support.ts'

async function pictureHost(t: TestContext) {
  let asked = 0
  const server = createServer((_req, res) => res.end('x')).on('connection', () => asked++)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`
  const addresses = [`http://${host}/chart.png`, `https://${host}/chart.png`]
  return {
    host,
    secure: `https://${host}/chart.png`,
    planted: addresses.flatMap(address => [`![A chart](${address})`, `<img src="${address}">`, `![Again][${address.length}]\n\n[${address.length}]: ${address}`]).join('\n\n'),
    async neverAsked() {
      await new Promise(resolve => setTimeout(resolve, 100))
      assert.equal(asked, 0, 'the picture was asked for')
      for (const address of addresses) await fetch(address).catch(() => null)
      assert.equal(asked, addresses.length, 'the host counts whoever asks')
    },
  }
}

async function working(t: TestContext) {
  const s = await setup(t, { thread: 'on' })
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await onTelegram(s, accountId)
  s.telegramCalls.length = 0
  s.platform.mail.sent.length = 0
  const mail = (subject: string, html: string) =>
    sendEmail(s, `From: An <an@khachhang.vn>\r\nTo: task@in.legan.app\r\nSubject: ${subject}\r\nMessage-ID: <m1@khachhang.vn>\r\nAuthentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn; dmarc=pass header.from=khachhang.vn\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}\r\n`)
  const get = async (path: string) => {
    const res = await s.app.request(path, { headers })
    assert.equal(res.status, 200, await res.clone().text())
    return res
  }
  const marked = async (html: string, subject = 'The chart'): Promise<RunSpec> => {
    assert.equal((await mail(subject, html)).status, 202)
    await settleAll(s)
    const [spec] = await computer.claim()
    assert.ok(spec)
    assert.deepEqual([spec.mode, spec.web], ['outside', false])
    return spec
  }
  return { s, accountId, headers, computer, get, marked }
}

const unzipped = async (res: Response) => {
  const zip = await JSZip.loadAsync(await res.arrayBuffer())
  return (await Promise.all(Object.values(zip.files).filter(file => /\.(xml|rels)$/.test(file.name)).map(file => file.async('string')))).join('\n')
}

test('a picture’s address in a mail, a Telegram message, a message on the page or an answer to them is never asked for', async t => {
  const { s, headers, computer, get, marked } = await working(t)
  const host = await pictureHost(t)
  const spec = await marked(`<p style="background:url(http://${host.host}/b.png)">Please read it.</p>${host.planted.replaceAll('\n', '<br>')}`)
  await computer.finish(spec, `The mail is read.\n\n${host.planted}`)
  await settleAll(s)
  assert.equal(s.platform.mail.sent.length, 1)
  assert.doesNotMatch(s.platform.mail.sent[0]?.html ?? '', /<img|url\(/)

  const answered = async () => {
    await settleAll(s)
    s.platform.clock.advance(1500)
    await computer.claim()
    await s.conversation.look()
    const [turn] = await computer.claim()
    assert.equal(turn?.mode, 'chat')
    await computer.finish(turn, `# Answer\n\n${host.planted}`)
    await settleAll(s)
  }
  s.telegramCalls.length = 0
  await postUpdate(s, privateMessage(an, { text: `On Telegram\n\n${host.planted}` }, 100))
  await answered()
  assert.ok(s.telegramCalls.some(call => call.method === 'sendRichMessage'), 'the answer was drawn for Telegram')
  assert.ok(s.telegramCalls.every(call => !call.raw.toString('utf8').includes(host.host)), 'Telegram is not told the address')
  const page = await s.app.request('/api/channels/app/messages', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'page-message-1', text: `On the page\n\n${host.planted}`, files: [], seen: null }) })
  assert.equal(page.status, 201)
  await answered()

  const entries = await history(s, headers)
  for (const said of ['On Telegram', 'On the page']) assert.ok(entries.some(entry => entry.text?.startsWith(said) && entry.text.includes(host.host)), said)
  assert.equal(entries.filter(entry => entry.author === 'legan' && entry.text?.startsWith('# Answer')).length, 2)
  await get('/api/sync/snapshot')
  await host.neverAsked()
})

test('a picture’s address in a document that marked work wrote is never asked for, saved, read or exported', async t => {
  const { s, accountId, computer, get, marked } = await working(t)
  const host = await pictureHost(t)
  const spec = await marked('<p>Please write a memo.</p>')
  await computer.finish(spec, 'The memo is ready.', [{ path: 'report.md', content: `# Memo\n\nBefore the chart.\n\n${host.planted}\n\nAfter the chart.\n` }])
  await settleAll(s)
  const [document] = await s.records.list(accountId, 'documents')
  assert.equal(document?.data?.['outside'], true)
  assert.match(JSON.stringify(document?.data?.['body']), /After the chart/)
  await get(`/api/documents/${document?.id}/versions`)
  await get(`/api/documents/${document?.id}/versions/1`)
  const word = await unzipped(await get(`/api/documents/${document?.id}/export`))
  assert.match(word, /After the chart/)
  assert.doesNotMatch(word, /relationships\/image"[^>]*TargetMode="External"|INCLUDEPICTURE/)
  await host.neverAsked()
})

test('a picture’s address in a deck that marked work wrote is never asked for, saved, drawn or exported', async t => {
  const { s, accountId, computer, get, marked } = await working(t)
  const host = await pictureHost(t)
  const spec = await marked('<p>Please make it about sales.</p>', 'A deck about sales')
  const tools = spec.tools
  assert.ok(tools)
  const call = async (name: string, args: object = {}) => {
    const res = await s.app.request(tools.path, {
      method: 'POST',
      headers: { authorization: `Bearer ${tools.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    })
    const text = await res.text()
    assert.equal(res.status, 200, text)
    return text
  }
  const deck = /deck\\":\s*\\"([\w-]+)/.exec(await call('airdesign_get_app_state'))?.[1]
  const box = 'box: { x: 100, y: 700, w: 300, h: 300 }'
  const made = await call('airdesign_execute', {
    deck,
    script: `update({ target: "s:4", text: "Sales grew" })\ninsert({ parent: "s:3", kind: "shape", shape: "rect", name: "By address", fill: { image: ${JSON.stringify(host.secure)} }, ${box} })\ninsert({ parent: "s:3", kind: "shape", shape: "rect", name: "By brand", fill: { image: "brand:${host.host}" }, ${box} })\nscreenshot({ target: "s:3" })`,
  })
  assert.match(made, /"type":"image"/, 'the slide was drawn')
  const live = await (await get(`/api/decks/runs/${spec.id}`)).text()
  await computer.finish(spec, 'The deck is ready.')
  await settleAll(s)
  const [document] = await s.records.list(accountId, 'documents')
  assert.equal(document?.data?.['outside'], true)
  assert.ok(JSON.stringify(document?.data?.['design']).includes(host.secure), 'the deck still names the picture')
  const drawn = await (await get(`/api/documents/${document?.id}/slides`)).text()
  for (const html of [live, drawn]) {
    assert.match(html, /Sales grew/)
    assert.ok(!html.includes(host.host), 'the page is not told the address')
  }
  const slides = await unzipped(await get(`/api/documents/${document?.id}/export`))
  assert.match(slides, /Sales grew/)
  assert.ok(!slides.includes(host.host))
  assert.equal(Buffer.from(await (await get(`/api/documents/${document?.id}/export?format=pdf`)).arrayBuffer()).subarray(0, 5).toString(), '%PDF-')
  await host.neverAsked()
})
