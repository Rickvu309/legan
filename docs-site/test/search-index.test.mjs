import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { indexSearch, searchable, spaced } from '../scripts/search.mjs'
import { withFolded, withoutFolded } from '../src/search/fold.ts'
import { segments, toHit } from '../src/search/results.ts'

const page = `<!doctype html><html lang="en"><head><title>Telegram</title></head><body><main><article data-pagefind-body="">
<h1>Telegram</h1><p>Send work from Telegram.</p>
<div class="docs-table"><table><thead><tr><th>You send</th><th>It goes to</th></tr></thead><tbody><tr><td>A reply</td><td>The issue</td></tr></tbody></table></div>
<h2 id="see-also">See also</h2>
<div class="cards mdx-cards"><a class="cards-item mdx-card" href="/channels/email"><span class="cards-icon"><span class="ico" aria-hidden="true"></span></span><span class="cards-title">Email<span class="ico cards-arrow" aria-hidden="true"></span></span><span class="cards-text">Send requests from your mail app.</span></a><a class="cards-item no-icon mdx-card" href="/install"><span class="cards-title">Install the runner</span><span class="cards-text">Connect the computer.</span></a></div>
</article></main></body></html>`

function fragments(dir) {
  const folder = join(dir, 'pagefind', 'fragment')
  return readdirSync(folder).map(name => {
    const raw = gunzipSync(readFileSync(join(folder, name))).toString()
    return JSON.parse(raw.slice(raw.indexOf('{')))
  })
}

test('spaced separates blocks and design-system parts without touching inline text', () => {
  assert.equal(spaced('<td>A</td><td>B</td>'), '<td>A </td><td>B </td>')
  assert.equal(spaced('<span class="cards-title">Email</span><span class="cards-text">Send</span>'), ' <span class="cards-title">Email</span> <span class="cards-text">Send</span>')
  assert.equal(spaced('<p>See <a href="/x">Work</a>s and <strong>this</strong>.</p>'), '<p>See <a href="/x">Work</a>s and <strong>this</strong>. </p>')
})

test('search excerpts keep a space where a card or a table cell ends', async () => {
  const dist = mkdtempSync(join(tmpdir(), 'docs-search-'))
  try {
    writeFileSync(join(dist, 'index.html'), page)
    assert.equal(await indexSearch(dist), 1)
    const [fragment] = fragments(dist)
    const text = fragment.content
    for (const words of ['You send It goes to', 'A reply The issue', 'See also Email', 'Email Send requests', 'mail app. Install the runner', 'Install the runner Connect']) {
      assert.ok(text.includes(words), `"${words}" in: ${text}`)
    }
    for (const joined of ['sendIt', 'replyThe', 'alsoEmail', 'EmailSend', 'app.Install', 'runnerConnect']) assert.ok(!text.includes(joined), joined)
  } finally {
    rmSync(dist, { recursive: true, force: true })
  }
})

async function searching(pages, ask) {
  const dist = mkdtempSync(join(tmpdir(), 'docs-search-'))
  const server = createServer((req, res) => {
    try { res.end(readFileSync(join(dist, new URL(req.url, 'http://localhost').pathname))) } catch { res.writeHead(404).end() }
  })
  const before = Object.getOwnPropertyDescriptors(globalThis)
  try {
    for (const [name, title, body] of pages) {
      mkdirSync(join(dist, name))
      writeFileSync(join(dist, name, 'index.html'), `<!doctype html><html lang="en"><body><article data-pagefind-body=""><h1>${title}</h1>${body}</article></body></html>`)
    }
    await indexSearch(dist)
    await new Promise(ok => server.listen(0, '127.0.0.1', ok))
    const origin = `http://127.0.0.1:${server.address().port}`
    const { fetch } = globalThis
    const location = { href: origin + '/', origin }
    Object.assign(globalThis, { window: globalThis, location, document: { querySelector: () => ({ getAttribute: () => 'en' }), currentScript: null, location }, fetch: (url, options) => fetch(new URL(url, origin), options) })
    const pagefind = await import(pathToFileURL(join(dist, 'pagefind/pagefind.js')).href)
    await pagefind.options({ excerptLength: 22, basePath: origin + '/pagefind/', baseUrl: '/', noWorker: true })
    await pagefind.init()
    await ask(async words => {
      const { results } = await pagefind.search(words)
      return Promise.all(results.map(async result => toHit(await result.data())))
    })
  } finally {
    for (const name of ['window', 'location', 'document', 'fetch']) {
      if (before[name]) Object.defineProperty(globalThis, name, before[name])
      else delete globalThis[name]
    }
    server.closeAllConnections()
    server.close()
    rmSync(dist, { recursive: true, force: true })
  }
}

const same = 'Some other words fill this page so that all pages are of one length.'

test('a Vietnamese word is found when đ is typed as d, and shown as it is written', async () => {
  await searching([
    ['calendar', 'Đặt lịch họp', `<h2 id="gui">Gửi lời mời</h2><p>${same} Ở Đà_Nẵng hãy đặt, rồi gửi.</p>`],
    ['file', 'The dat file', `<h2 id="format">Format</h2><p>${same} Open a dat file here.</p>`],
    ['week', 'Lịch tuần', `<h2 id="xem">Xem</h2><p>${same} Xem lịch ở nhà.</p>`],
  ], async find => {
    const urls = async words => (await find(words)).map(hit => hit.url)
    assert.deepEqual(await urls('dat'), ['/file', '/calendar'], 'the word as typed comes first')
    assert.deepEqual(await urls('Đặt'), ['/calendar'])
    assert.deepEqual(await urls('đặt'), ['/calendar'])
    assert.deepEqual(await urls('dat lich'), ['/calendar'], 'both words count')
    assert.deepEqual(await urls('đặt lịch'), ['/calendar'])
    assert.deepEqual(await urls('"đặt lịch"'), ['/calendar'])
    assert.deepEqual(await urls('da nang'), ['/calendar'])
    for (const words of ['dat', 'dat lich', 'đặt', 'da nang']) {
      const hit = (await find(words)).find(({ url }) => url === '/calendar')
      const shown = [hit.title, ...hit.excerpt.map(part => part.text), ...hit.sections.flatMap(({ title, excerpt }) => [title, ...excerpt.map(part => part.text)])].join(' ')
      assert.equal(hit.title, 'Đặt lịch họp')
      assert.ok(shown.includes('Đà_Nẵng'), shown)
      assert.doesNotMatch(shown, /dat|da_/i, words)
    }
    const [{ text }] = (await find('dat lich'))[0].sections.flatMap(({ excerpt }) => excerpt).filter(part => part.mark)
    assert.equal(text, 'đặt,')
  })
})

test('only words with đ get a second form, and links and names in the page keep theirs', () => {
  assert.equal(searchable('<p>Work_order and lịch</p>'), '<p>Work_order and lịch </p>')
  assert.equal(searchable('<a href="/đi" title="Đi">Đi</a>'), '<a href="/đi" title="Đi">Đi_Di</a>')
  for (const text of ['Đà_Nẵng', 'đa_da', 'Đi_xa', 'đ', 'Đặt lịch'.normalize('NFD'), 'Bien_ban_đa_duyet']) assert.equal(withoutFolded(withFolded(text)), text)
  assert.deepEqual(segments('Work_order <mark>Đi_Di</mark>.'), [{ text: 'Work_order ', mark: false }, { text: 'Đi', mark: true }, { text: '.', mark: false }])
})
