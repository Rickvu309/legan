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

test('a name lookup combines references and journeys only when both cover the whole tree', async t => {
  const files = fixture({
    'app/src/Orbit.tsx': 'export function Orbit() { return null }',
    'app/flow.steps': 'go Orbit',
  })
  t.after(files.cleanup)
  files.write('site/src/Menu.tsx', 'const Menu = () => <Orbit />')
  const calls = []
  const tree = repo(files.root, (command, args, options, done) => {
    calls.push(args)
    return execFile(command, args, options, done)
  })
  const all = await find('Orbit', { repo: tree })
  assert.match(all.text, /journeys app\/flow.steps:1 go Orbit/)
  assert.match(all.text, /used     1 time in 1 file: site\/src\/Menu.tsx/)
  assert.equal(calls.filter(args => args.includes('-w')).length, 1)
  const scoped = await find('Orbit', { repo: tree, within: ['app/src'] })
  assert.match(scoped.text, /journeys app\/flow.steps:1 go Orbit/)
  assert.match(scoped.text, /used     nowhere outside/)
  assert.ok(!calls.some(args => args[0] === 'ls-files'))
  const path = await find('Menu.tsx', { repo: tree })
  assert.match(path.text, /^site\/src\/Menu.tsx/)
  await tree.files()
  assert.equal(calls.filter(args => args[0] === 'ls-files').length, 1)
})

test('a miss keeps suggestions and shorter phrases without collecting their locations', async t => {
  const files = fixture({
    'app/src/View.tsx': 'export const Horizon = () => <p>Find workspace</p>',
    'app/src/View.css': '.horizon-bar { display: block }',
  })
  t.after(files.cleanup)
  const tree = repo(files.root, (command, args, options, done) => {
    if (args.includes('-o')) assert.ok(args.includes('-h'))
    return execFile(command, ['-c', 'grep.lineNumber=true', ...args], options, done)
  })
  assert.match((await find('Horzon', { repo: tree })).text, /nearest  node ci\/dev.mjs find Horizon/)
  assert.match((await find('.horzon-bar', { repo: tree })).text, /nearest  node ci\/dev.mjs find .horizon-bar/)
  assert.match((await find('find new workspace', { repo: tree })).text, /nearest  node ci\/dev.mjs find "find workspace"/)
})
