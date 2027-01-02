import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { OPEN, isOpen, keepOpen, withoutHeld } from '../src/held.mjs'
import { mdxToMarkdown } from '../src/mdx/markdown.mjs'
import { ON_FOR_EVERYONE } from '../src/products.mjs'

const words = (source, conversation) => mdxToMarkdown(source, { open: { conversation } }).trim()

test('a sentence shows its present words until its switch is on, then the new ones', () => {
  const source = 'Before. <When held="conversation">Old **words**.</When><When open="conversation">New [words](/product/work).</When> After.'
  assert.equal(words(source, false), 'Before. Old **words**. After.')
  assert.equal(words(source, true), 'Before. New [words](/product/work). After.')
})

test('a section, a card and a table row can wait too', () => {
  const source = '<When open="conversation">\n\n## Later\n\nText.\n\n</When>\n\n<Cards>\n<When open="conversation"><Card title="Later" href="/x">Soon.</Card></When>\n<Card title="Now" href="/y">Here.</Card>\n</Cards>\n\n| A | B |\n| --- | --- |\n| One | <When held="conversation">old</When><When open="conversation">new</When> |'
  assert.doesNotMatch(words(source, false), /Later|Soon|new/)
  for (const said of ['## Later', '[Later](/x): Soon.', '[Now](/y): Here.', 'new']) assert.ok(words(source, true).includes(said), said)
})

test('a table row whose cells all wait is gone until its switch is on', () => {
  const source = '| A | B |\n| --- | --- |\n| One | |\n| <When open="conversation">Two</When> | <When open="conversation">Later</When> |'
  assert.equal(words(source, false).split('\n').length, 3)
  assert.match(words(source, true), /\| Two \| Later \|/)
})

test('a page that waits leaves the content and its folder list, and comes back when its switch is on', () => {
  const entries = [
    { path: 'docs/channels/meta.json', meta: { pages: ['later', 'email'] } },
    { path: 'docs/product/meta.json', meta: { pages: ['later'] } },
    { path: 'docs/channels/later.mdx', frontmatter: { title: 'Later', waits: 'conversation' } },
    { path: 'docs/channels/email.mdx', frontmatter: { title: 'Email' } },
  ]
  const held = withoutHeld(entries, { conversation: false })
  assert.deepEqual(held.map(({ path }) => path), ['docs/channels/meta.json', 'docs/product/meta.json', 'docs/channels/email.mdx'])
  assert.deepEqual(held.slice(0, 2).map(({ meta }) => meta.pages), [['email'], ['later']])
  assert.deepEqual(withoutHeld(entries, { conversation: true }), entries)
})

test('a name that is no switch, and a When without one side, stop the build', () => {
  assert.throws(() => isOpen('conversatoin'), /has no "conversatoin"/)
  assert.throws(() => withoutHeld([{ path: 'docs/a.mdx', frontmatter: { waits: 'nothing' } }]), /has no "nothing"/)
  for (const attributes of [[], [{ name: 'open', value: 'conversation' }, { name: 'held', value: 'conversation' }]]) {
    assert.throws(() => keepOpen({ children: [{ name: 'When', attributes, children: [] }] }), /takes one of/)
  }
})

test('the agent page explains suggested moves only when sub-agents are open', () => {
  const page = readFileSync(join(import.meta.dirname, '../content/docs/product/agent.mdx'), 'utf8')
  const shown = subagents => mdxToMarkdown(page, { open: { subagents } })
  assert.doesNotMatch(shown(false), /Move to Office desktop|dismisses the suggestion|sub-agent/i)
  assert.match(shown(false), /Move to another computer/)
  assert.match(shown(true), /Move to Office desktop….*dismisses the suggestion/)
  assert.match(shown(true), /A sub-agent keeps working on its original computer/)
})

test('the agent page and the Teams page say what the conversation reads only once it is open', () => {
  const page = name => readFileSync(join(import.meta.dirname, '../content/docs', name + '.mdx'), 'utf8')
  for (const name of ['product/agent', 'admin/people']) {
    assert.doesNotMatch(words(page(name), false), /conversation with Legan/, name)
    assert.match(words(page(name), true), /conversation with Legan, it can also search your items/, name)
  }
  assert.match(words(page('product/agent'), false), /It does not browse the rest of your workspace on its own\./)
  assert.doesNotMatch(words(page('product/agent'), true), /does not browse/)
})

test('the Telegram page says where a message goes: a new issue now, an answer once the conversation is open', () => {
  const page = readFileSync(join(import.meta.dirname, '../content/docs/channels/telegram.mdx'), 'utf8')
  const [now, later] = [words(page, false), words(page, true)]
  assert.match(now, /\| Any other message +\| A new issue +\|/)
  assert.doesNotMatch(now, /your-conversation|Legan answers it/)
  assert.match(later, /\| Any other message +\| Legan answers it, /)
  assert.doesNotMatch(later, /\| Any other message +\| A new issue +\|/)
})

test('the Telegram page names notices and /pause only once notices are on', () => {
  const page = readFileSync(join(import.meta.dirname, '../content/docs/channels/telegram.mdx'), 'utf8')
  for (const conversation of [false, true]) {
    const now = mdxToMarkdown(page, { open: { conversation, notices: false } })
    assert.doesNotMatch(now, /pause|notice/i)
    assert.match(now, /## Connect your bot\n\nOpen \*\*Bot\*\*\. If \*\*Bot settings\*\* isn't open yet, select the gear at the top\./)
    const later = mdxToMarkdown(page, { open: { conversation, notices: true } })
    assert.match(later, /## Notices/)
    assert.equal(later.match(/^\| `\/pause/gm).length, 3)
    assert.equal(later.includes('/channels/your-conversation#choose-your-notices'), conversation)
  }
})

test('the Email page names notices by email only once they are on', () => {
  const page = readFileSync(join(import.meta.dirname, '../content/docs/channels/email.mdx'), 'utf8')
  assert.doesNotMatch(mdxToMarkdown(page, { open: { mailNotices: false } }), /notice|unsubscribe/i)
  assert.match(mdxToMarkdown(page, { open: { mailNotices: true, mailTryAgain: false } }), /## Get notices by email[\s\S]*unsubscribe/)
})

test('the Email page names the link that tries failed work again only once it is open', () => {
  const page = readFileSync(join(import.meta.dirname, '../content/docs/channels/email.mdx'), 'utf8')
  const shown = mailTryAgain => mdxToMarkdown(page, { open: { mailNotices: true, mailTryAgain } })
  assert.doesNotMatch(shown(false), /Try (it )?again\*\*|7 days\. After/)
  assert.match(shown(true), /\*\*Try it again\*\*[\s\S]*The link works for 7 days\./)
})

test('the Telegram page names buttons only once they are on, and those of the conversation only once that is open too', () => {
  const page = readFileSync(join(import.meta.dirname, '../content/docs/channels/telegram.mdx'), 'utf8')
  const shown = (telegramButtons, conversation) => mdxToMarkdown(page, { open: { notices: true, conversation, telegramButtons } })
  for (const conversation of [false, true]) {
    assert.doesNotMatch(shown(false, conversation), /button|Try again|Less of this|Not this/)
    assert.match(shown(true, conversation), /has buttons:[\s\S]*\*\*Try again\*\*[\s\S]*\*\*Less of this\*\*/)
    assert.equal(/\*\*Not this\*\*/.test(shown(true, conversation)), conversation)
  }
})

test('the docs do not name the conversation in the product list while its page still waits', () => {
  assert.ok(OPEN.conversation || !ON_FOR_EVERYONE.BOT_THREAD, 'BOT_THREAD is on for everyone: set conversation to true in docs-site/src/held.mjs too')
})

test('the daily note is on no page until its own switch is on, also when the conversation and the notices are', () => {
  const page = (name, open) => mdxToMarkdown(readFileSync(join(import.meta.dirname, '../content/docs/channels', name + '.mdx'), 'utf8'), { open })
  for (const name of ['telegram', 'email', 'your-conversation']) {
    const [before, after] = [false, true].map(dailyNote => page(name, { conversation: true, notices: true, mailNotices: true, dailyNote }))
    assert.doesNotMatch(before, /daily note|for a single issue|Where, when and how many/i, name)
    assert.match(after, /\*\*Daily note\*\*/, name)
  }
  assert.match(page('your-conversation', { conversation: true, notices: true, mailNotices: true, dailyNote: false }), /Legan sets no reminders at a time you choose/)
})

test('the guides name Factory for Members only once the workspace can give it, and until then keep that only the Owner builds', () => {
  const page = (path, factoryMembers) => mdxToMarkdown(readFileSync(join(import.meta.dirname, '../content/docs', path), 'utf8'), { open: { invitations: true, factoryMembers } })
  for (const path of ['admin/people.mdx', 'software-factory/index.mdx', 'software-factory/quickstart.mdx', 'software-factory/build-a-work-order.mdx']) {
    assert.doesNotMatch(page(path, false), /with Factory|Members with Factory|You don’t have Factory|Always on/, path)
  }
  assert.match(page('software-factory/build-a-work-order.mdx', false), /only the Owner can build, run tests and deliver work/)
  const people = page('admin/people.mdx', true)
  assert.match(people, /## Choose who has Factory/)
  for (const who of ['Admin', 'Member with Factory', 'Member without Factory']) assert.match(people, new RegExp(`\\*\\*${who}\\*\\*`))
  assert.doesNotMatch(page('software-factory/build-a-work-order.mdx', true), /only the Owner can build/)
  assert.match(page('software-factory/index.mdx', true), /\[Members\]\(\/admin\/people#choose-who-has-factory\)/)
})

test('the guide explains which other chats agents can use and when the web stays off', () => {
  const page = readFileSync(join(import.meta.dirname, '../content/docs/product/agent.mdx'), 'utf8')
  const shown = subagents => mdxToMarkdown(page, { open: { ...OPEN, subagents } })
  assert.match(shown(false), /Legan reads only what you give it/)
  assert.doesNotMatch(shown(false), /can also read your other chats|can’t use the web from then on/)
  assert.doesNotMatch(shown(true), /Legan reads only what you give it/)
  assert.match(shown(true), /can also read your other chats/)
  assert.match(shown(true), /asks them questions and gives them work/)
  assert.match(shown(true), /can’t use the web from then on/)
})

const published = name => mdxToMarkdown(readFileSync(join(import.meta.dirname, '../content/docs', name + '.mdx'), 'utf8'))

test('the published guide links to sub-agents and explains when to send a message now', () => {
  assert.ok(isOpen('subagents'))
  const agent = published('product/agent')
  assert.match(agent, /Send now/)
  assert.match(agent, /Codex 0\.177\.3 or newer/)
  assert.match(agent, /rule files/)
  assert.match(agent, /codex resume/)
  assert.match(agent, /20 messages to sub-agents and your other chats together/)
  assert.match(agent, /files with a question or a review/)
  assert.match(agent, /ends the talk for this request/)
  assert.match(published('product/work'), /product\/sub-agents/)
  const sub = published('product/sub-agents')
  assert.match(sub, /Legan doesn’t start work on a Windows computer yet, so no sub-agent runs there\./)
  assert.match(sub, /45 seconds/)
  assert.match(sub, /3 sub-agents at once/)
  assert.match(sub, /10 sub-agents/)
  assert.match(sub, /never starts sub-agents/)
  assert.equal(sub.includes('legan source add'), OPEN.ownSources)
  const log = published('resources/changelog')
  assert.match(log, /January 2, 2027/)
  assert.match(log, /Send now/)
  assert.match(log, /product\/sub-agents/)
})

test('the guide gives the computer requirements for Codex to work with text from someone else', () => {
  for (const name of ['your-computer/what-runs-where', 'your-computer/claude-code-and-codex', 'channels/email']) {
    const text = published(name)
    assert.doesNotMatch(text, /Legan has opened (this|such)|not open to Codex yet/, name)
    assert.match(text, /Codex 0\.177\.3 or newer/, name)
    assert.match(text, /Legan 0\.2\.218 or newer/, name)
    assert.match(text, /macOS or Linux/, name)
  }
})

test('the published guide explains how to use and remove an AI address without a provider login', () => {
  const guide = published('your-computer/claude-code-and-codex')
  for (const words of ['legan source add', 'Anthropic Messages', 'Responses', 'hidden prompt', 'legan source remove', 'AI addresses you added', 'do not need to sign in', 'Codex can’t search the web']) assert.ok(guide.includes(words), words)
  assert.match(published('product/sub-agents'), /OLLAMA_CONTEXT_LENGTH=65536 ollama serve/)
  assert.match(published('your-computer/what-runs-where'), /normally shows when you last changed the address/)
  assert.match(published('product/sub-agents'), /In our tests/)
  assert.match(published('resources/changelog'), /AI address of your own/)
})
