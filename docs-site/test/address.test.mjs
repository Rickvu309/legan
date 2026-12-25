import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { mdxFiles } from '../scripts/shots.mjs'

const root = join(import.meta.dirname, '..')
const content = join(root, 'content')
const INSTALL = ['https://legan.app/install.sh', 'https://legan.app/install.ps1']
const ONLY_THERE = 'install\\.(?:sh|ps1)|privacy|terms'
const EXPLAINS_THE_MOVE = 'docs/resources/new-address.mdx'

const OLD = new RegExp(`(?<![\\w.@-])(?:www\\.)?legan\\.app\\b(?!/(?:${ONLY_THERE})(?![\\w/-]))`)

const CHANGELOG = 'docs/resources/changelog.mdx'
const oldNames = text => text.split('\n').filter(line => /\btask app\b|\bTask settings\b|\*\*Task\*\*/i.test(line))

const files = [...mdxFiles(content), join(root, 'test/fixtures/kitchen-sink.mdx'), join(root, 'AGENTS.md')]

const installsIn = text => [...text.matchAll(/[^\s"'`(|<>]*\/install\.(?:sh|ps1)\b/g)].map(match => match[0])
const wrongInstalls = text => installsIn(text).filter(address => !INSTALL.includes(address))
const oldAddresses = text => text.split('\n').filter(line => OLD.test(line))

test('every install command downloads from legan.app', () => {
  assert.deepEqual(wrongInstalls('curl -fsSL https://task.legan.app/install.sh | bash\nirm http://legan.app/install.ps1 | iex\ncurl legan.app/install.sh'), ['https://task.legan.app/install.sh', 'http://legan.app/install.ps1', 'legan.app/install.sh'])
  const seen = new Set()
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    assert.deepEqual(wrongInstalls(text), [], relative(root, file))
    for (const address of installsIn(text)) seen.add(address)
  }
  assert.deepEqual([...seen].sort(), [...INSTALL].sort())
})

test('pages send people to office.legan.app, and only the page about the move names the old address', () => {
  assert.equal(oldAddresses('[log in](https://legan.app/login)\n`legan.app/` and a name\nhttps://www.legan.app').length, 3)
  assert.deepEqual(oldAddresses('https://office.legan.app/login\ntask@in.legan.app support@legan.app\nhttps://docs.legan.app\nirm https://legan.app/install.ps1 | iex\n[Privacy](https://legan.app/privacy) and [Terms](https://legan.app/terms)'), [])
  for (const file of mdxFiles(content)) {
    if (relative(content, file) === EXPLAINS_THE_MOVE) continue
    assert.deepEqual(oldAddresses(readFileSync(file, 'utf8')), [], relative(root, file))
  }
})

test('no page calls Office by its old name, but the page about the move and the old changelog entry', () => {
  assert.equal(oldNames('Select **Task app**\nin the task app\n**Task settings** leaves the Factory\nOpen **Task**').length, 4)
  assert.deepEqual(oldNames('task@in.legan.app\nTask pages use steps\nthe task folder\nIn Office, open **Settings**'), [])
  for (const file of mdxFiles(content)) {
    if ([EXPLAINS_THE_MOVE, CHANGELOG].includes(relative(content, file))) continue
    assert.deepEqual(oldNames(readFileSync(file, 'utf8')), [], relative(root, file))
  }
})
