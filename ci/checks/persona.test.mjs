import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { OLD_PERSONA, check, digest, linesNaming } from './persona.mjs'
import { repo } from './fixtures/repo.mjs'

const banned = { longest: 12, digests: new Set([digest('ada lovelace'), digest('zoë'), digest('lovelacecorp')]) }

const r = repo({
  'app/src/data/seed.js': "{ name: 'Tuấn Đỗ', email: 'tuan@kestrel.example' }\n",
  'docs/notes.md': 'Ada wrote to Lovelace.\n',
  'app/public/logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0x61, 0x64, 0x61, 0x20, 0x6c, 0x6f, 0x76, 0x65, 0x6c, 0x61, 0x63, 0x65]),
})
after(r.cleanup)

test('only identical clean bytes can skip a local scan under the same rule', t => {
  const files = repo({ 'people.txt': 'Ada Livesafe' })
  t.after(files.cleanup)
  const run = (persona = banned) => check({ ...files, persona, reuse: true })
  assert.deepEqual(run(), [])
  const cache = join(files.root, '.git/legan-persona.json')
  const saved = readFileSync(cache, 'utf8')
  assert.deepEqual(JSON.parse(saved).clean, [digest('Ada Livesafe')])
  assert.ok(!saved.includes('Livesafe'))
  assert.deepEqual(run(), [])
  files.write('people.txt', 'Ada Lovelace')
  files.write('new.txt', 'Zoë')
  const problems = ['new.txt:1 names the old seed persona.', 'people.txt:1 names the old seed persona.']
  assert.deepEqual(run(), problems)
  assert.deepEqual(run(), problems)
  assert.deepEqual(run({ ...banned, longest: 2 }), [])
  assert.deepEqual(run(), problems)
  assert.deepEqual(run({ ...banned, digests: new Set() }), [])
  assert.deepEqual(run(), problems)
  files.write('.git/legan-persona.json', '{')
  assert.deepEqual(run(), problems)
})

test('keeps only SHA-256 digests, so the check never spells the old persona out', () => {
  assert.ok(OLD_PERSONA.digests.size > 0)
  for (const hex of OLD_PERSONA.digests) assert.match(hex, /^[0-9a-f]{64}$/)
})

test('passes a repo of made-up people, and skips binary files', () => {
  assert.deepEqual(check({ ...r, persona: banned }), [])
})

test('finds a banned phrase in any case, spacing or accents, and names only the file and line', () => {
  assert.deepEqual(linesNaming('Hello\n  ADA   Lovelace wrote this\nbye', banned), [2])
  assert.deepEqual(linesNaming('from: Àda Lövelace', banned), [1])
  assert.deepEqual(linesNaming('mail ada@lovelacecorp.example', banned), [1])
  assert.deepEqual(linesNaming("'Zoë’s laptop'", banned), [1])
  assert.deepEqual(linesNaming('Zoe and Ada met Lovelace', banned), [])
  assert.deepEqual(linesNaming('slug: lovelacecorp2', banned), [1])
  assert.deepEqual(linesNaming('one\ntwo Ada\nLovelace three', banned), [2])
  assert.deepEqual(linesNaming('ada lovelace', { ...banned, longest: 11 }), [])
  r.write('app/src/people.js', "export const owner = 'Ada  Lovelace'\n")
  r.write('site/src/page.html', '<p>Zoë</p>\n')
  assert.deepEqual(check({ ...r, persona: banned }), [
    'app/src/people.js:1 names the old seed persona.',
    'site/src/page.html:1 names the old seed persona.',
  ])
  r.remove('app/src/people.js')
  r.remove('site/src/page.html')
})

test('repeated phrases still report every line and a clean scan cannot clear a later check', t => {
  const files = repo({ 'a.md': 'Ada Lovelace\nAda Lovelace\n', 'b.md': 'Àda\nLovelace\nAda Lovelace' })
  t.after(files.cleanup)
  assert.deepEqual(check({ ...files, persona: { longest: 12, digests: new Set() } }), [])
  assert.deepEqual(check({ ...files, persona: banned }), [
    'a.md:1 names the old seed persona.',
    'a.md:2 names the old seed persona.',
    'b.md:1 names the old seed persona.',
    'b.md:3 names the old seed persona.',
  ])
})

test('a valid JSON cache with a damaged clean list cannot hide a violation', t => {
  const files = repo({ 'people.txt': 'Ada Livesafe' })
  t.after(files.cleanup)
  const scan = () => check({ ...files, persona: banned, reuse: true })
  assert.deepEqual(scan(), [])
  const cache = '.git/legan-persona.json'
  const saved = JSON.parse(readFileSync(join(files.root, cache), 'utf8'))
  const bad = 'Ada Lovelace'
  files.write('people.txt', bad)
  files.write(cache, JSON.stringify({ ...saved, clean: [...saved.clean, digest(bad)] }))
  assert.deepEqual(scan(), ['people.txt:1 names the old seed persona.'])
  assert.deepEqual(JSON.parse(readFileSync(join(files.root, cache), 'utf8')).clean, [])
})
