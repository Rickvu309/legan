import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { indexSearch, spaced } from '../scripts/search.mjs'

const page = `<!doctype html><html lang="en"><head><title>Telegram</title></head><body><main><article data-pagefind-body="">
<h1>Telegram</h1><p>Send work from Telegram.</p>
<div class="docs-table"><table><thead><tr><th>You send</th><th>It goes to</th></tr></thead><tbody><tr><td>A reply</td><td>The issue</td></tr></tbody></table></div>
<h2 id="see-also">See also</h2>
<div class="cards mdx-cards"><a class="cards-item mdx-card" href="/channels/email"><span class="cards-icon"><span class="ico" aria-hidden="true"></span></span><span class="cards-title">Email<span class="mdx-card-arrow" aria-hidden="true"></span></span><span class="cards-text">Send requests from your mail app.</span></a><a class="cards-item no-icon mdx-card" href="/install"><span class="cards-title">Install the runner</span><span class="cards-text">Connect the computer.</span></a></div>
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
