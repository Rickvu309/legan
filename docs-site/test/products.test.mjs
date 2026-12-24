import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mdxToMarkdown } from '../src/mdx/markdown.mjs'
import { productFact, productRows } from '../src/mdx/product-rows.mjs'
import { ON_FOR_EVERYONE, PRODUCTS } from '../src/products.mjs'

const page = name => readFileSync(join(import.meta.dirname, '../content/docs', name + '.mdx'), 'utf8')
const list = JSON.parse(readFileSync(join(import.meta.dirname, '../../server/src/platform/products.json'), 'utf8'))
const { products, steps } = list

for (const [name, on] of [['off', false], ['on', true]]) {
  test(`the row carries each product's name, stage and line from the list, with its setting ${name} for everyone`, () => {
    const rows = productRows({ BOT_THREAD: on, HUB: on })
    assert.deepEqual(rows.map(row => [row.name, row.stage]), products.map(product => [product.name, product.stage]))
    assert.deepEqual(rows.map(row => row.parts.map(part => [part.name, part.stage])), products.map(product => (product.parts ?? []).map(part => [part.name, part.stage])))
    assert.deepEqual(rows.map(row => row.line), products.map(product => (on && product.fullLine) || product.line))
  })
}

test('a product has a link only while its address is open', () => {
  const some = { key: 'x', name: 'X', stage: 'Beta', line: 'Does x.', address: 'https://x.legan.app', parts: [] }
  assert.deepEqual(productRows({}, [{ ...some, open: true }, { ...some, open: false }]).map(row => row.link), ['https://x.legan.app', null])
})

test('the Markdown form of the row says the same', () => {
  assert.deepEqual(mdxToMarkdown('<Products />').trim().split('\n'), productRows().map(({ name, stage, line, note, link, parts }) => `- ${link ? `[${name}](${link})` : `**${name}**`} (${stage}): ${line}${note ? ` ${note}` : ''}${parts.map(part => ` ${part.name} (${part.stage}).`).join('')}`))
})

for (const [when, note] of [['is there', 'Open to a few people for now.'], ['is not there', null]]) {
  test(`the home, the page on how the products fit and Stages follow the list when a note ${when}`, t => {
    const was = PRODUCTS.map(product => product.note)
    t.after(() => PRODUCTS.forEach((product, i) => { product.note = was[i] }))
    PRODUCTS.forEach(product => { product.note = null })
    const factory = PRODUCTS.find(product => product.key === 'factory')
    factory.note = note
    const { name, stage, line } = factory
    assert.equal(productRows().find(row => row.key === 'factory').note, note)
    const lineIn = (path, start) => mdxToMarkdown(page(path)).split('\n').filter(text => text.startsWith(start) && text.includes(stage))
    const [home] = lineIn('index', `- [${name}]`)
    const [row] = lineIn('how-it-works/how-the-products-fit', `| ${name} `)
    const [stages] = lineIn('how-it-works/stages', `- ${name}:`)
    const more = note ? ` ${note}` : ''
    assert.ok(home.endsWith(`(${stage}): ${line}${more}`), home)
    assert.match(row.split('|')[3].trimEnd(), note ? /pull request\. Open to a few people for now\.$/ : /pull request\.$/)
    assert.equal(stages, `- ${name}: ${stage}${more}`)
  })
}

test('the pages say what a reader must know before they rely on it', () => {
  const said = [
    ['software-factory/use-an-account-on-another-computer', "Tailscale's free plan is for non-commercial use."],
    ['resources/new-address', "In Safari, logging out of one app doesn't clear text you left at the other app's address."],
    ...['index', 'software-factory/index', 'your-computer/install', 'your-computer/claude-code-and-codex', 'channels/email', 'channels/telegram'].map(name => [name, 'Drafting in the Factory and the newest decks need Claude Code.']),
  ]
  assert.deepEqual(said.filter(([name, sentence]) => !page(name).includes(sentence)), [])
})

test('a page prints a fact of a product or of its part, and refuses one the list does not have', () => {
  for (const stage of ['In development', 'Beta']) {
    const now = [{ key: 'router', name: 'Router', line: 'Short.', fullLine: 'Full.', setting: 'HUB', stage: 'Beta', parts: [{ key: 'hub', name: 'A hub', stage }] }]
    const on = { HUB: stage === 'Beta' }
    assert.equal(productFact({ of: 'router', part: 'hub', show: 'stage' }, on, now), stage)
    assert.equal(productFact({ of: 'router', show: 'line' }, on, now), on.HUB ? 'Full.' : 'Short.')
  }
  assert.throws(() => productFact({ of: 'offcie', show: 'name' }), /no name for offcie/)
  assert.throws(() => productFact({ of: 'router', part: 'hub', show: 'line' }), /no line for router, hub/)
})

test('the page on how the products fit is built from the steps in the product list', () => {
  const markdown = mdxToMarkdown(page('how-it-works/how-the-products-fit'))
  const nameOf = key => { const product = products.find(item => item.key === key); return product.open ? product.name : 'Legan' }
  const filled = text => text.replace(/\{(\w+)\}/g, (_, key) => nameOf(key))
  assert.ok(markdown.includes(steps.map(({ who, text }, i) => `${i + 1}. **${filled(who)}** ${filled(text)}`).join('\n')), markdown)
  const hub = products.flatMap(product => product.parts ?? []).find(part => part.key === 'hub')
  assert.match(markdown, new RegExp(`^\\| ${hub.name} +\\| ${hub.stage} +\\|`, 'm'))
  for (const { name, stage, note } of [...products, hub]) assert.ok(mdxToMarkdown(page('how-it-works/stages')).includes(`- ${name}: ${stage}${note ? ` ${note}` : ''}\n`), name)
})

test('a page says nothing of what is not open yet, and says it as soon as the list opens it', t => {
  const was = ON_FOR_EVERYONE.OWN_SOURCES
  t.after(() => { ON_FOR_EVERYONE.OWN_SOURCES = was })
  const says = on => {
    ON_FOR_EVERYONE.OWN_SOURCES = on
    return mdxToMarkdown(page('your-computer/what-runs-where')).split('When you add an AI address to the computer').length - 1
  }
  assert.deepEqual([says(false), says(true)], [0, 1])
  assert.throws(() => mdxToMarkdown('<WhenOpen setting="OWN_SOURCE">\n\nText.\n\n</WhenOpen>'), /does not say whether "OWN_SOURCE" is on/)
})
