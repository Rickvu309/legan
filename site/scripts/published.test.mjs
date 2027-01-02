import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { legalCards, shareValues } from './cards.mjs'
import { buildPage } from './pages.mjs'
import { EVERYTHING, FORMER, markGaps, pagesFor, PUBLISHED, withLegalTag } from './published.mjs'
import { readTimes } from './times.mjs'

const pages = [
  { file: 'index.html', path: '/', unless: 'home', html: () => 'the present page' },
  { file: 'index.html', path: '/', when: 'home', html: () => 'the new page' },
  { file: 'privacy.html', path: '/privacy', when: 'legal', html: ({ home }) => `privacy, home ${home}` },
]
const shown = (published, options) => pagesFor(pages, published, options).map(({ file, html }) => [file, html])

test('one line opens a page and the same line takes it back', () => {
  assert.deepEqual(shown({ home: false, legal: false }), [['index.html', 'the present page']])
  assert.deepEqual(shown({ home: true, legal: true }), [['index.html', 'the new page'], ['privacy.html', 'privacy, home true']])
})

test('a published page with an unfilled place stops the build, and only a draft may show it', () => {
  const gap = [{ file: 'terms.html', when: 'legal', html: () => 'You must be [OWNER AND LAWYER: age] years old, for [LEG-373: days].' }]
  assert.throws(() => pagesFor(gap, { legal: true }), /terms\.html is published with 2 unfilled: \[OWNER AND LAWYER: age\]/)
  assert.deepEqual(pagesFor(gap, { legal: false }), [])
  assert.equal(pagesFor(gap, { legal: true }, { draft: true }).length, 1)
  assert.equal(markGaps('on [OWNER: date].'), 'on <mark>[OWNER: date]</mark>.')
})

test('a page that waits for a name nobody publishes, or shares a file with another, stops the build', () => {
  assert.throws(() => pagesFor([{ file: 'a.html', when: 'legel', html: () => '' }], { legal: true }), /does not say whether "legel" is published/)
  assert.throws(() => pagesFor([{ file: 'a.html', html: () => '' }, { file: 'a.html', html: () => '' }], {}), /Two pages want to be a\.html/)
})

test('a part of a page waits for its own line, and nothing of it is left before', () => {
  const page = '<p>One.<span data-when="hub"> Two.</span></p><section data-when="hub" id="b"><p>Three.</p></section><p data-when="hub">Four.</p>'
  const html = published => pagesFor([{ file: 'a.html', html: () => page }], published)[0].html
  assert.equal(html({ hub: false }), '<p>One.</p>')
  assert.equal(html({ hub: true }), '<p>One.<span> Two.</span></p><section id="b"><p>Three.</p></section><p>Four.</p>')
  assert.throws(() => html({}), /does not say whether "hub" is published/)
  assert.throws(() => pagesFor([{ file: 'a.html', html: () => '<div data-when="hub">Two.</div>' }], { hub: false }), /Only a section, a paragraph or a span can wait/)
})

const times = Object.fromEntries(Object.entries(await readTimes()).map(([key, time]) => [`time:${key}`, time]))
const dayExists = text => {
  const day = new Date(`${text} UTC`)
  return !Number.isNaN(day.getTime()) && day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) === text
}

for (const card of legalCards) test(`${card.path} as it is published shows the date of its text once, and that day exists`, () => {
  const file = card.path.slice(1) + '.html'
  const values = { ...shareValues(card), home: '/', login: '/login', signup: '/signup', nav: '', legal: '', ...times }
  const [{ html }] = pagesFor([{ file, html: () => buildPage(file, { css: '', font: { url: '' }, values }) }], { ...PUBLISHED, legal: true }, { draft: true })
  const shown = html.split('<!--').map((part, i) => i ? part.split('-->').slice(1).join('-->') : part).join('')
  const dates = [...shown.matchAll(/<p>Date of this text: ([^<]*)\.<\/p>/g)].map(([, date]) => date)
  assert.equal(dates.length, 1, `${file} shows ${dates.length} lines "Date of this text: <day> <month> <year>."`)
  assert.ok(dayExists(dates[0]), `${file} is dated ${JSON.stringify(dates[0])}, which is no day of the calendar written like 5 May 2026`)
})

test('Privacy and Terms can open before the hub, and then say nothing about it', () => {
  for (const file of ['privacy.html', 'terms.html']) {
    const source = readFileSync(join(import.meta.dirname, '../src', file), 'utf8')
    const [{ html }] = pagesFor([{ file, html: () => source }], { ...EVERYTHING, hub: false }, { draft: true })
    assert.match(source, /\bhub\b/i)
    assert.doesNotMatch(html, /\bhub\b|time:hubRecord/i)
  }
})

test('Privacy says that notices pass through Telegram, and that one not sent is stored too', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  const block = start => source.split('\n').find(line => line.includes(start)) ?? ''
  assert.match(block('<li><strong>Telegram.</strong>'), /notices/)
  assert.match(block('<strong>Mail and Telegram.</strong>'), /notices[^.]*not sen[dt]/)
  assert.match(block('<strong>Mail and Telegram.</strong>').replace(/<span data-when=.*?<\/span>/g, ''), /record of which notices/)
})

test('Privacy says that the number of a chat goes after the days the server keeps an answer, with no exception', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  const section = source.slice(source.indexOf('id="if-you-do-not-have-an-account"')).split('</section>')[0]
  assert.match(section, /number of your chat for \{\{time:botAnswer\}\}/)
  assert.doesNotMatch(section, /until the account|without a time limit/)
})

test('Privacy says which calls a hub records, what its log names, and when all of it goes', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  for (const fact of [
    /a record for \{\{time:hubRecord\}\} of each call that a model began to answer\./,
    /turn the hub off, the last records stay until it is on again/,
    / log on that computer names the computer or the teammate, the account[^.]*time[^.]*result of each request to a model that the hub took/,
    /notes requests the hub turned away, and why/,
    /tokens and requests by day, computer, account, model and kind of work, with the names of the computers and accounts\. Once a day, we delete the numbers that are older than \{\{time:hubCounts\}\}\./,
    /also keeps the name and the computer of each teammate\. If an older version of Legan removed the hub, their old list stays on that computer in a file that gives nobody access/,
    /While the hub is on, it removes lines of the log older than \{\{time:hubLog\}\} once a day\. A hub that is off removes nothing until it is on again\. A line without a readable time stays\./,
    /opened last in Factory<span data-when="hub"> and the teammates’ hubs you agreed to use<\/span>\./,
    /records, the totals, the limits, the lists of teammates and the log all go when you remove Legan[^.]*another Legan account connects it/,
  ]) assert.match(source, fact)
})

test('Privacy says what a hub means for a teammate, what each of the two accounts holds, and when it goes', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  const section = source.slice(source.indexOf('<section data-when="hub"')).split('</section>')[0]
  for (const fact of [
    /between the teammate’s computer, the hub, and the AI service\. They do not pass through our server, and we never receive the code\./,
    /The hub’s owner can read what the teammate sends and what comes back, and can change the answers\./,
    /In the account of the hub’s owner[^.]*the name the owner wrote[^.]*computer in Tailscale[^.]*random mark[^.]*last used the hub\./,
    /their tokens and requests by day, account, model and kind of work, with that name\./,
    /up to five earlier marks if the teammate joined again[^.]*\./,
    /We use the earlier marks to find the teammate a waiting limit or removal is for, to tell whose access has ended, and to show a teammate’s name again with their earlier counts if they join again\. We keep them as long as the teammate is in the hub’s entry\. An earlier mark can also be in the numbers from that time and in earlier versions of the entry, which stay longer\./,
    /In the account of the teammate[^.]*the mark[^.]*the name of the hub’s owner[^.]*whether the hub answers[^.]*offers[^.]*own tokens and requests by day, model and kind of work\./,
    /For a teammate whose computer the owner lets in without a code, we store the same, and that there was no code\. When their access has ended, we keep the random mark and that there was no code, so that the owner can remove the name\. We keep this at most until the owner removes the hub’s computer from Legan\./,
    /The numbers stay, with their name, until they are older than \{\{time:hubCounts\}\}, or until the owner removes the hub’s computer from Legan if that is sooner\./,
    /access of a teammate has ended, the owner can remove the name in Router\. For a teammate who was let in without a code, this works only while we still know that there was no code\. The name then leaves Legan’s counts for that access\. Earlier versions of the hub’s entry in the owner’s account still hold it, and the hub’s own files on its computer can hold it too\. The counts stay as long as before, with the random mark that the hub made, and this can’t be undone\. After a name is removed, we keep the mark until the owner removes the hub’s computer from Legan\. If the teammate joins the hub again, the counts can show their name again\./,
    /If the owner removes the hub’s computer from Legan while a removal still waits for the hub, we keep the random mark of that teammate, so that the access can still be ended if that computer is connected to the same Legan account again\. We delete it when the hub tells us that the access has ended\. Otherwise the mark stays until the owner’s account is deleted\./,
    /If the owner removed them, that entry stays, marked as refused, until they leave or join another hub\./,
    /The teammate’s own numbers stay until they remove their computer from Legan/,
    /A job that Legan sends through the hub is stored like any other job, with its request and its answer, in the account of the teammate only\./,
    /Neither this nor deleting the teammate’s Legan account deletes anything in the account of the hub’s owner\./,
    /<p>Earlier versions of each entry stay until the account that holds it is deleted\./,
  ]) assert.match(section, fact)
})

test('Privacy says what a limit for a teammate stores in each of the two accounts, and how the hub counts', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  const section = source.slice(source.indexOf('<section data-when="hub"')).split('</section>')[0]
  for (const fact of [
    /If the owner sets a limit for a teammate, we store the limit, how much of it is used, when it starts again, and whether it is reached\./,
    /a change of a limit, until the hub has taken it\./,
    /In the account of the teammate[^.]*when their limit starts again if it is reached/,
    /Those of the owner have[^.]*their limit and how much of it was used\. Those of the teammate have[^.]*when a reached limit started again\./,
    /the hub estimates the count from the length of the texts, without keeping them\./,
  ]) assert.match(section, fact)
})

test('Privacy says what is stored when a job stops because of a hub', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  assert.match(source, /<span data-when="hub"> If a job stops because of a hub, we store why, and when/)
})

test('Privacy says which test cases a chat in Factory has read', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  const block = source.split('\n').find(line => line.includes('<strong>What the agent did.</strong>')) ?? ''
  assert.match(block, /For each chat in Factory we also store which test cases the agent has read, also when it read their steps in a work order\./)
})

test('Privacy says what is stored about “Read your workspace” once the conversation opens', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  const [held, open] = [false, true].map(conversation => pagesFor([{ file: 'privacy.html', html: () => source }], { ...EVERYTHING, conversation }, { draft: true })[0].html)
  assert.doesNotMatch(held, /Read your workspace|read your workspace/)
  for (const fact of [
    /turn “Read your workspace” off, we store when, until you turn it on again\./,
    /Even if you delete the conversation, we keep a record until your account is deleted/,
    /whether Legan could read your workspace/,
    /what work it proposed and whether it went ahead/,
    /We clear that copy when the answer ends/,
    /An answer sent to Telegram can include words from the app or your workspace/,
    /Deleting a note leaves the original message/,
  ]) assert.match(open, fact)
})

test('Privacy says which finished steps stay after an account is deleted, for the days the server keeps them', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  const stays = source.slice(source.indexOf('<p>Some things stay after that:</p>')).split('</ul>')[0]
  assert.match(stays, /deleted the original of a mail, for up to \{\{time:finishedStep\}\}\. Each has the id of the mail and a scrambled mark of its original, but no address and no text\./)
})

test('Privacy says how to delete a message once notices open, and the rest once the conversation opens', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  const shownWith = open => pagesFor([{ file: 'privacy.html', html: () => source }], { ...EVERYTHING, ...open }, { draft: true })[0].html
  const notices = [/delete a message or a notice/, /until you delete it/, /hold a deleted message/, /stays when you delete the notice/, /issue it started or was added to stays[^.]*text of your message/, /jobs of the issue/, /address Legan answers to/, /record that the message arrived/]
  const conversation = [/delete the whole conversation/, /what you ask Legan to remember/]
  const said = open => [notices, conversation].map(facts => facts.map(fact => fact.test(shownWith(open))))
  assert.deepEqual(said({ notices: false, conversation: false }), [[false, false, false, false, false, false, false, false], [false, false]])
  assert.deepEqual(said({ notices: true, conversation: false }), [[true, true, true, true, true, true, true, true], [false, false]])
  assert.deepEqual(said({ notices: true, conversation: true }), [[true, true, true, true, true, true, true, true], [true, true]])
})

test('Privacy names notices by mail only once they open, and its sentence on mail reads well both times', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  const shownWith = mailNotices => pagesFor([{ file: 'privacy.html', html: () => source }], { ...EVERYTHING, mailNotices }, { draft: true })[0].html.replace(/<\/?span>/g, '')
  const [held, open] = [false, true].map(shownWith)
  assert.ok(held.includes('which is sign-in codes, replies with their files, and answers to senders we did not accept. It keeps'))
  assert.ok(open.includes('which is sign-in codes, replies with their files, and answers to senders we did not accept, and also notices, if you choose to get them by mail. It keeps'))
  for (const fact of [/mark of its unsubscribe link, what the link turns off, and the time\. We keep that until your account is deleted/, /copies of mailed replies and notices/]) {
    assert.doesNotMatch(held, fact)
    assert.match(open, fact)
  }
})

test('Privacy says nothing about an AI address you add until that is open to everyone', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  const says = sources => pagesFor([{ file: 'privacy.html', html: () => source }], { ...EVERYTHING, sources }, { draft: true })[0].html
  const held = says(false)
  const open = says(PUBLISHED.sources)
  for (const words of ['sources/list.json', 'mark made from the name', 'normally shows when you last changed the address', 'until the workspace is deleted', 'leave that workspace', 'without your key', 'Anyone who runs the address']) {
    assert.ok(!held.includes(words), words)
    assert.ok(open.includes(words), words)
  }
})

test('Privacy names what the daily note stores only once it opens', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  const [held, open] = [false, true].map(dailyNote => pagesFor([{ file: 'privacy.html', html: () => source }], { ...EVERYTHING, dailyNote }, { draft: true })[0].html)
  assert.doesNotMatch(held, /daily note/)
  assert.match(open, /If you turn on the daily note, we store the time you chose, the day it was last due, and when we last wrote you one\./)
})

test('Privacy names the buttons in Telegram only once they open', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  const shownWith = telegramButtons => pagesFor([{ file: 'privacy.html', html: () => source }], { ...EVERYTHING, telegramButtons }, { draft: true })[0].html
  for (const fact of [/has buttons, we store scrambled marks of them, and what your press changed/, /what your press changed can stay until your account is deleted/, /Telegram also sees which button you press/]) {
    assert.doesNotMatch(shownWith(false), fact)
    assert.match(shownWith(true), fact)
  }
})

test('only the sign-in page is told that Privacy and Terms are open, and only while they are', () => {
  const html = '<head>\n  <title>Legan</title>\n</head>'
  assert.equal(withLegalTag('login.html', html, { legal: true }), '<head>\n  <title>Legan</title>\n  <meta name="legan-legal" content="on">\n</head>')
  assert.equal(withLegalTag('login.html', html, { legal: false }), html)
  for (const page of ['index.html', 'choose.html']) assert.equal(withLegalTag(page, html, { legal: true }), html)
})

test('Privacy names the link that tries failed work again, and what it stores, only once it opens', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  const shownWith = mailTryAgain => pagesFor([{ file: 'privacy.html', html: () => source }], { ...EVERYTHING, mailTryAgain }, { draft: true })[0].html
  for (const fact of [/scrambled mark of that link\. We delete the mark when you delete the notice/, /started it again with the link in a mail, we store the email address of your account\./]) {
    assert.doesNotMatch(shownWith(false), fact)
    assert.match(shownWith(true), fact)
  }
})

test('the check build opens everything, and no Worker ships it', () => {
  assert.deepEqual(Object.keys(EVERYTHING), Object.keys(PUBLISHED))
  assert.ok(Object.values(EVERYTHING).every(open => open === true))
  const folder = config => JSON.parse(readFileSync(join(import.meta.dirname, '..', config), 'utf8')).assets.directory
  assert.deepEqual([folder('wrangler.jsonc'), folder('lab.wrangler.jsonc')], ['./dist', './dist-lab'])
})

test('the way back is built from the pages that are open now, with only the home page closed', () => {
  assert.deepEqual(FORMER, { ...PUBLISHED, home: false })
})

test('Privacy explains connected apps and separates the two lists from Factory history', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/privacy.html'), 'utf8')
  const [{ html }] = pagesFor([{ file: 'privacy.html', html: () => source }], PUBLISHED, { draft: true })
  assert.match(html, /app receives only what you allow.*maker’s terms/)
  assert.match(html, /list of actions.*ids.*revisions.*result.*\{\{time:agentActions\}\}/)
  assert.match(html, /parts of a text.*check results.*\{\{time:agentReads\}\}/)
  assert.match(html, /delete your account.*Factory history.*ids.*names of connected apps/)
})
