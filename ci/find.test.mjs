import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { test } from 'node:test'
import { repo as fixture } from './checks/fixtures/repo.mjs'
import { find } from './dev/find/answer.mjs'
import { repo } from './dev/find/repo.mjs'

test('a Git without PCRE retries once, then keeps using extended patterns for the rest of the answer', async t => {
  const files = fixture({
    'app/src/Card.tsx': 'export function Card() { return <p>Hello</p> }',
    'app/src/Card.stories.tsx': "  title: 'Pages/Card',\n  component: Card,\nexport const Empty = {}",
  })
  t.after(files.cleanup)
  files.write('app/src/Screen.tsx', 'const Screen = () => <Card />')
  let retries = 0
  const fallback = repo(files.root, (command, args, options, done) => {
    if (!args.includes('-P')) return execFile(command, args, options, done)
    retries++
    done({ code: 128 }, '')
  })
  const regular = repo(files.root)
  for (const query of ['Card', 'Hello', 'pages-card--empty', 'Cadr']) {
    const answer = await find(query, { repo: regular })
    assert.deepEqual(await find(query, { repo: fallback }), answer)
    if (query === 'Card') {
      assert.match(answer.text, /pages-card--empty/)
      assert.match(answer.text, /Screen\.tsx/)
    }
  }
  assert.equal(retries, 1)
})

test('a miss is final, and a literal -E stays a search term', async () => {
  const calls = []
  const r = repo('.', (command, args, options, done) => {
    if (args[0] === 'grep') calls.push(args.slice(5, args.indexOf('--')))
    done({ code: 1 }, '')
  })
  await r.grep(['-i', '-E', 'missing'])
  await r.grep(['-F', '-e', '-E'])
  await r.grep(['-o', '-E', 'missing'])
  assert.deepEqual(calls, [['-i', '-P', 'missing'], ['-F', '-e', '-E'], ['-o', '-P', 'missing']])
})

test('removing one word leaves at least one complete half, so a miss takes one suggestion scan', async t => {
  const files = fixture({ 'app/src/Text.tsx': 'const label = "No results"' })
  t.after(files.cleanup)
  const scans = []
  let failProbe = false
  const tree = repo(files.root, (command, args, options, done) => {
    if (args.includes('-F')) scans.push(args)
    if (failProbe && args.includes('-q')) return done({ code: 128 }, '')
    return execFile(command, args, options, done)
  })
  const ask = async query => (await find(query, { repo: tree })).text
  const miss = 'a long message with several completely missing pieces of text'
  const result = await ask(miss)
  assert.equal(scans.length, 2)
  assert.ok(scans[1].includes('-q'))
  failProbe = true
  assert.equal(await ask(miss), result)
  assert.equal(scans.length, 4 + miss.split(' ').length)
  files.write('app/src/new.css', '.x { content: "TWO THREE FOUR FIVE SIX SEVEN" }')
  failProbe = false
  const query = 'one two three four five six seven'
  assert.match(await ask(query), /"two three four five six seven"/)
  files.write('app/src/new.css', '')
  files.write('app/src/more.ts', 'const text = "one two three four five six"')
  assert.match(await ask(query), /"one two three four five six"/)
  files.write('app/src/new.css', '.x { content: "TWO THREE FOUR FIVE SIX SEVEN" }')
  failProbe = true
  const exact = await ask(query)
  assert.match(exact, /"two three four five six seven"\n +node ci\/dev.mjs find "one two three four five six"/)
  failProbe = false
  assert.equal(await ask(query), exact)
})
