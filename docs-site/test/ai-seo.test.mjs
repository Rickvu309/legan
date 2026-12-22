import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildTree } from '../src/tree/tree.mjs'
import { groupOf, llmsText, mdxToMarkdown, pageMarkdown, sections } from '../scripts/llms.mjs'
import { checkPageFiles, metaFor, ogPath, robotsTxt, sitemapXml } from '../scripts/seo.mjs'
import { ogKey, writeOgImages } from '../scripts/og.mjs'

const ORIGIN = 'https://docs.legan.app'

const page = (path, title, description = title + ' page.') => ({ path, frontmatter: { title, description } })
const tree = buildTree([
  { path: 'docs/meta.json', meta: { pages: ['index', 'get-started'] } },
  page('docs/index.mdx', 'Introduction'),
  { path: 'docs/get-started/meta.json', meta: { title: 'Get Started', pages: ['quickstart'] } },
  page('docs/get-started/quickstart.mdx', 'Quickstart'),
  page('learn/index.mdx', 'Learn'),
])

const SAMPLE = `---
title: Sample
description: A sample.
---
Press <Kbd>⌘</Kbd> <Kbd>K</Kbd> or read [Quickstart](/get-started/quickstart).

<Callout tone="accent">A tip with **bold** text.</Callout>

<Steps>
<Step title="Connect">

Open **Settings**.

\`\`\`bash title="install"
bun run x
\`\`\`

</Step>
<Step title="Send">Send it.</Step>
</Steps>

<Tabs items={["macOS", "Linux"]}>
<Tab value="macOS">Mac text.</Tab>
<Tab value="Linux">Linux text.</Tab>
</Tabs>

<Accordion title="Why?">Because.</Accordion>

<Screenshot story="pages--settings" alt="Settings" />

<Cards>
<Card title="Quickstart" href="/get-started/quickstart" icon="book">Start here.</Card>
</Cards>
`

test('MDX components become plain Markdown without JSX', () => {
  const out = mdxToMarkdown(SAMPLE, { origin: ORIGIN })
  assert.doesNotMatch(out, /<\/?[A-Z]/)
  assert.doesNotMatch(out, /^title:/m)
  assert.match(out, /Press ⌘ K or read \[Quickstart\]\(https:\/\/docs\.legan\.app\/get-started\/quickstart\)/)
  assert.match(out, /> \*\*Tip\*\*\n>\n> A tip with \*\*bold\*\* text\./)
  assert.match(out, /1\. \*\*Connect\*\*\n\n {3}Open \*\*Settings\*\*\./)
  assert.match(out, /```bash\n {3}bun run x\n {3}```/)
  assert.match(out, /2\. \*\*Send\*\*\n\n {3}Send it\./)
  assert.match(out, /\*\*macOS\*\*\n\nMac text\./)
  assert.match(out, /\*\*Why\?\*\*\n\nBecause\./)
  assert.match(out, /!\[Settings\]\(https:\/\/docs\.legan\.app\/shots\/pages--settings-light\.webp\)/)
  assert.match(out, /- \[Quickstart\]\(https:\/\/docs\.legan\.app\/get-started\/quickstart\): Start here\./)
  assert.doesNotMatch(mdxToMarkdown(SAMPLE), /shots/)
})

test('each page file starts with its title and description', () => {
  const quickstart = tree.pages.find(item => item.url === '/get-started/quickstart')
  assert.equal(pageMarkdown(quickstart, 'Body.\n'), '# Quickstart\n\nQuickstart page.\n\nBody.\n')
})

test('llms.txt lists every page by tab and group', () => {
  const text = llmsText(tree, ORIGIN)
  assert.match(text, /^# Legan Docs\n\n> /)
  assert.match(text, /## Docs\n\n- \[Introduction\]\(https:\/\/docs\.legan\.app\/index\.md\): Introduction page\.\n\n### Get Started\n\n- \[Quickstart\]\(https:\/\/docs\.legan\.app\/get-started\/quickstart\.md\): Quickstart page\./)
  assert.match(text, /## Learn\n\n- \[Learn\]\(https:\/\/docs\.legan\.app\/learn\.md\)/)
  assert.deepEqual(sections(tree).flatMap(({ groups }) => groups.flatMap(group => group.pages.map(item => item.url))), ['/', '/get-started/quickstart', '/learn'])
  assert.equal(groupOf(tree, tree.pages[1]), 'Get Started')
  assert.equal(groupOf(tree, tree.pages[0]), 'Docs')
})

test('sitemap, robots and share meta point at docs.legan.app', () => {
  const dates = new Map(tree.pages.map(item => [item.file, '2026-12-01']))
  const xml = sitemapXml(tree.pages, ORIGIN, dates)
  assert.equal((xml.match(/<url>/g) ?? []).length, 3)
  assert.match(xml, /<loc>https:\/\/docs\.legan\.app\/get-started\/quickstart<\/loc>\n {4}<lastmod>2026-12-01<\/lastmod>/)
  assert.equal(robotsTxt(ORIGIN), 'User-agent: *\nAllow: /\n\nSitemap: https://docs.legan.app/sitemap.xml\n')
  assert.equal(ogPath('/'), '/og/index.png')
  assert.equal(ogPath('/learn/tutorials/first'), '/og/learn/tutorials/first.png')
  const { meta, links } = metaFor({ title: 'Quickstart', description: 'D.', canonical: ORIGIN + '/get-started/quickstart' })
  const get = key => meta.find(item => item.property === key || item.name === key)?.content
  assert.equal(get('og:image'), ORIGIN + '/og/get-started/quickstart.png')
  assert.equal(get('twitter:card'), 'summary_large_image')
  assert.equal(get('og:url'), ORIGIN + '/get-started/quickstart')
  assert.deepEqual(links, [{ rel: 'alternate', type: 'text/markdown', href: '/get-started/quickstart.md' }])
  assert.equal(metaFor({ title: 'Missing', description: 'D.', canonical: ORIGIN + '/404' }).links.length, 0)
})

test('share images are 1200x630 PNGs and unchanged pages are not rendered again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-docs-og-'))
  try {
    const pages = [{ url: '/get-started/quickstart', title: 'Quickstart', group: 'Get Started' }]
    const first = await writeOgImages({ dist: join(dir, 'dist'), pages, cacheDir: join(dir, 'cache') })
    assert.deepEqual(first, { rendered: 1, reused: 0 })
    const again = await writeOgImages({ dist: join(dir, 'dist'), pages, cacheDir: join(dir, 'cache') })
    assert.deepEqual(again, { rendered: 0, reused: 1 })
    const png = readFileSync(join(dir, 'dist/og/get-started/quickstart.png'))
    assert.equal(png.toString('ascii', 1, 4), 'PNG')
    assert.equal(png.readUInt32BE(16), 1200)
    assert.equal(png.readUInt32BE(20), 630)
    assert.notEqual(ogKey(pages[0]), ogKey({ ...pages[0], title: 'Quickstart 2' }))
    assert.equal(readdirSync(join(dir, 'cache')).length, 1)
    assert.deepEqual(checkPageFiles(join(dir, 'dist'), pages), ['dist/llms.txt is missing', '/get-started/quickstart has no /get-started/quickstart.md'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
