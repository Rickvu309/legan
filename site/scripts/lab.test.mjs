import assert from 'node:assert/strict'
import test from 'node:test'
import { labDate, labPage } from './lab.mjs'

const NOTHING = 'Nothing to try yet, as of'
const sample = {
  name: 'Meeting <notes>',
  question: 'Can a short recording replace typed notes?',
  stage: 'Trying it',
  firstShown: '2027-01-04',
  lastChanged: '2027-01-11',
  decideBy: '2027-02-01',
  needs: 'A phone with a microphone',
  link: 'https://lab.legan.app/notes',
  learned: null,
}
const exploring = { ...sample, stage: 'Exploring', needs: null, link: null }
const ended = { ...sample, stage: 'Ended', learned: 'People went back to typing.' }
const page = entries => labPage({ entries, date: '2026-12-24' })

test('with no entries the page says there is nothing to try yet, with the date it is given', () => {
  const html = page([])
  assert.ok(html.includes(`${NOTHING} <time datetime="2026-12-24">24 December 2026</time>.`))
  assert.ok(!html.includes('<article'))
  assert.equal(html.match(/<h1[\s>]/g).length, 1)
})

test('an entry takes the place of that line and shows everything a visitor needs', () => {
  const html = page([sample])
  assert.ok(!html.includes(NOTHING))
  assert.equal(html.match(/<article/g).length, 1)
  for (const text of ['Meeting &lt;notes&gt;', sample.question, 'Trying it', '4 January 2027', '11 January 2027', '1 February 2027', sample.needs, `href="${sample.link}"`]) assert.ok(html.includes(text), text)
  assert.ok(!html.includes('What we learned'))
})

test('an entry that ended keeps its note', () => {
  assert.ok(page([ended]).includes('People went back to typing.'))
})

test('an entry that breaks what the page promises about its stage stops the build', () => {
  const refused = [
    [{ ...sample, stage: 'Alpha' }, /unknown stage "Alpha"/],
    [{ ...sample, link: null }, /"Trying it" needs link/],
    [{ ...sample, needs: '' }, /"Trying it" needs needs/],
    [{ ...sample, decideBy: null }, /"Trying it" needs decideBy/],
    [{ ...exploring, link: sample.link }, /"Exploring" cannot have link/],
    [{ ...ended, learned: null }, /"Ended" needs learned/],
    [{ ...sample, link: 'javascript:alert(1)' }, /link must be an https address/],
    [{ ...sample, lastChanged: '2027-02-30' }, /lastChanged must be a date/],
    [{ ...sample, decidedBy: '2027-02-01' }, /unknown field decidedBy/],
  ]
  for (const [entry, message] of refused) assert.throws(() => page([sample, entry]), message)
  assert.ok(page([sample, exploring, ended]))
})

test('every link of the page is a full address or a place on the page', () => {
  const links = [...page([sample]).matchAll(/href="([^"]*)"/g)].map(([, href]) => href)
  assert.equal(links.filter(href => href === 'https://legan.app/login').length, 1)
  assert.equal(links.filter(href => href === 'https://legan.app/signup').length, 1)
  for (const href of links) assert.match(href, /^(https:\/\/|#|\/favicon\.svg$|\/fonts\/)/)
})

test('the date is the day in UTC', () => {
  assert.equal(labDate(new Date('2026-12-24T23:59:59Z')), '2026-12-24')
})
