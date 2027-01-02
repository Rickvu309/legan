import { execFileSync } from 'node:child_process'
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { buildSite, KIT_URL } from '../scripts/build.mjs'
import { EVERYTHING, OPEN } from '../src/held.mjs'
import { addressRows, productRows } from '../src/mdx/product-rows.mjs'
import { readContent } from '../src/tree/tree.mjs'

const dist = join(import.meta.dirname, '../dist')
const savedDist = join(import.meta.dirname, '../.dist-build-test-saved')
const waiting = readContent(join(import.meta.dirname, '../content')).filter(({ frontmatter }) => frontmatter?.waits)
const addressOf = path => path.replace(/^docs\//, '').replace(/(\/index)?\.mdx$/, '')
let reusedProductionDist = false

after(() => {
  if (existsSync(savedDist)) {
    rmSync(dist, { recursive: true, force: true })
    renameSync(savedDist, dist)
  }
})

function currentHead() {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: import.meta.dirname, encoding: 'utf8' }).trim()
}

function hasFreshProductionDist() {
  if (!existsSync(join(dist, 'index.html')) || !existsSync(join(dist, 'version.json')) || existsSync(join(dist, KIT_URL))) return false
  try {
    const { commit } = JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8'))
    return commit === currentHead()
  } catch {
    return false
  }
}

function filesNaming(words) {
  const files = readdirSync(dist, { recursive: true }).filter(name => statSync(join(dist, name)).isFile())
  return files.filter(name => {
    const bytes = readFileSync(join(dist, name))
    const text = (bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes).toString('utf8')
    return name.includes(words) || text.includes(words)
  })
}

test('the build renders every page as a full document', async () => {
  rmSync(savedDist, { recursive: true, force: true })
  if (hasFreshProductionDist()) {
    renameSync(dist, savedDist)
    reusedProductionDist = true
  }
  const { tree } = await buildSite({ quiet: true, kit: true, open: EVERYTHING })
  for (const url of ['/', '/learn', '/use-cases', '/resources/support']) assert.ok(tree.pages.some(page => page.url === url), url)
  for (const page of tree.pages) {
    const html = readFileSync(join(dist, page.url, 'index.html'), 'utf8')
    assert.match(html, /^<!doctype html><html lang="en">/)
    assert.ok(html.includes(`<title>${page.title} · Legan Docs</title>`), page.url)
    assert.ok(html.includes(`<link rel="canonical" href="https://docs.legan.app${page.url}"/>`), page.url)
    assert.ok(html.includes('<meta name="description"'), page.url)
    assert.ok(!/<script\b(?![^>]*\ssrc=)[^>]*>/i.test(html), `${page.url} has an inline script`)
    assert.ok(html.includes('href="/resources/support">Contact support'), page.url)
    assert.match(html, /<header class="docs-header">[\s\S]*?<a href="https:\/\/legan\.app\/home"[^>]*>legan\.app<\/a>[\s\S]*?<\/header>/, page.url)
  }
  assert.ok(existsSync(join(dist, '404.html')))
  assert.ok(existsSync(join(dist, 'favicon.svg')))
  const home = readFileSync(join(dist, 'index.html'), 'utf8')
  for (const part of ['id="what-do-you-want-to-do"', 'On this page', 'class="mdx-products"', 'class="cards mdx-cards"']) assert.ok(home.includes(part), part)
  const printed = home.split('<li class="mdx-product">').slice(1).map(row => row.split('</li>')[0])
  assert.deepEqual(printed.map(row => [row.match(/href="([^"]+)"/)?.[1] ?? null, row.includes('<strong>')]), productRows().map(({ link }) => [link, !link]))
  productRows().forEach(({ name, stage, line, parts }, i) => { for (const said of [name, stage, line, ...parts.flatMap(part => [part.name, part.stage])]) assert.ok(printed[i].includes(said), said) })
  const [, table] = readFileSync(join(dist, 'resources/new-address/index.html'), 'utf8').match(/<div class="mdx-table"[^>]*><table>(.*?)<\/table>/s)
  const addresses = table.split('<tr>').slice(2).map(row => [...row.matchAll(/>([^<]+)/g)].map(found => found[1]).join(''))
  assert.deepEqual(addresses.slice(1), addressRows().map(({ host, name, line }) => `${host}${name}: ${line}`))
  assert.equal(addresses[0], 'legan.appSign-in, and a page to choose a product.')
  const { commit, dirty, ...rest } = JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8'))
  assert.deepEqual([commit, typeof dirty, rest], [currentHead(), 'boolean', {}])
  for (const page of tree.pages) {
    const levels = [...readFileSync(join(dist, page.url, 'index.html'), 'utf8').matchAll(/<h([1-6])\b/g)].map(([, level]) => Number(level))
    assert.ok(levels.every((level, i) => level <= (levels[i - 1] ?? 0) + 1), `${page.url} skips a heading level: ${levels}`)
  }
  const script = readFileSync(join(dist, home.match(/src="(\/assets\/docs\.[^"]+\.js)"/)[1]), 'utf8')
  assert.ok(script.includes('scrollMarginTop'), 'the page script marks the section with the design system’s function')
  assert.doesNotMatch(script, /\bimport\s*["{*\w]|react\.dev|createElement\(["']/, 'the page script starts without React')
  const styles = readdirSync(join(dist, 'assets')).filter(name => name.endsWith('.css')).map(name => readFileSync(join(dist, 'assets', name), 'utf8')).join('')
  for (const part of ['.badge.sm', '.docs-body a:is(:not([class]),.mdx-link-external)']) assert.ok(styles.includes(part), `no style for ${part}`)
  const site = tree.pages.map(page => readFileSync(join(dist, page.url, 'index.html'), 'utf8')).join('\n')
  assert.ok(site.includes('<kbd class="kbd "><!-- -->⌘') || site.includes('>⌘</kbd>'), 'the ⌘ key prints as written')
})

test('an opened page is in the sidebar, the search, the sitemap and the Markdown forms', () => {
  assert.ok(waiting.length > 0)
  for (const { path, frontmatter } of waiting) {
    const address = addressOf(path)
    const files = filesNaming(frontmatter.title)
    for (const name of ['index.html', 'llms.txt', 'llms-full.txt', `${address}.md`, `${address}/index.html`]) assert.ok(files.includes(name), `${name} does not name ${frontmatter.title}`)
    assert.ok(files.some(name => name.startsWith('pagefind/fragment/')), `search does not find ${frontmatter.title}`)
    assert.ok(filesNaming(address).includes('sitemap.xml'))
  }
})

test('the kitchen sink renders every content kit part', () => {
  const html = readFileSync(join(dist, KIT_URL, 'index.html'), 'utf8')
  for (const tone of ['neutral', 'accent', 'pending', 'error']) assert.ok(html.includes(`callout tone-${tone}`), tone)
  assert.equal(html.match(/<li class="step mdx-step">/g)?.length, 3)
  assert.equal(html.match(/<a class="cards-item[^"]* mdx-card"/g)?.length, 4)
  assert.equal(html.match(/<span class="cards-title"><span>[^<]+<\/span><span class="ico cards-arrow"/g)?.length, 4, 'the arrow is the card’s own')
  assert.ok(html.includes('mdx-card" href="https://docs.anthropic.com/en/docs/claude-code" target="_blank" rel="noreferrer">'))
  assert.equal(html.match(/role="tablist"/g)?.length, 2)
  assert.equal(html.match(/role="tabpanel"/g)?.length, 6)
  assert.equal(html.match(/data-value="Windows" id="[^"]+" aria-labelledby/g)?.length, 2, 'tab panels sit right under their group')
  assert.equal(html.match(/data-mdx-accordion/g)?.length, 2)
  assert.ok(/<div class="collapse" inert="">/.test(html), 'accordions start closed')
  assert.ok(html.includes('<source srcSet="/shots/kit--sample-window-dark.webp" media="(prefers-color-scheme: dark)" data-theme-source="true"/>'))
  assert.ok(html.includes('width="960" height="600" loading="lazy" decoding="async"'))
  assert.ok(html.includes('aria-label="Enlarge screenshot: A sample Legan window with a sidebar and a document"'))
  assert.ok(html.includes('<span class="cblock-lang">TypeScript</span>'))
  const pres = html.match(/<pre\b[^>]*>/g) ?? []
  assert.equal(pres.length, 6)
  for (const pre of pres) assert.match(pre, /tabindex="0" role="group" aria-label="Code(, [^"]+)?"/, pre)
  assert.ok(html.includes('aria-label="Code, Bash"'))
  assert.ok(html.includes('aria-label="Code, TypeScript, runner/config.ts"'))
  assert.ok(html.includes('<span class="cblock-file">runner/config.ts</span>'))
  assert.equal(html.match(/cblock-line is-highlighted/g)?.length, 3)
  assert.ok(/<span class="sh-keyword">export<\/span>/.test(html), 'code is highlighted at build time')
  assert.ok(!/\sstyle="[^"]*--sh-/.test(html), 'token colours come from classes, not inline styles')
  assert.ok(html.includes('class="mdx-link-external"'))
  assert.ok(html.includes('(opens in a new tab)'))
  assert.ok(html.includes('<div class="mdx-table" role="group" aria-label="Table" tabindex="0"><table>'))
  assert.ok(html.includes('<kbd class="kbd mdx-kbd">⌘</kbd>'))
  assert.ok(!/<script\b(?![^>]*\ssrc=)[^>]*>|<style\b/i.test(html), 'no inline script or style element')
})

test('a production build has no kitchen sink and nothing that waits', async () => {
  if (reusedProductionDist && existsSync(savedDist)) {
    rmSync(dist, { recursive: true, force: true })
    renameSync(savedDist, dist)
  } else {
    await buildSite({ quiet: true })
  }
  assert.ok(!existsSync(join(dist, KIT_URL)))
  assert.ok(!existsSync(join(dist, 'shots/kit--sample-window-light.webp')))
  assert.equal(existsSync(join(dist, 'shots/pages-subagents--at-work-still-light.webp')), OPEN.subagents)
  for (const { path, frontmatter } of waiting.filter(({ frontmatter }) => !OPEN[frontmatter.waits])) {
    assert.deepEqual(filesNaming(addressOf(path)), [])
    assert.deepEqual(filesNaming(frontmatter.title), [])
  }
})
