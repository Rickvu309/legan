import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { CLEAN_FILES, OLD_PERSONA, check, digest, linesNaming } from './persona.mjs'
import { repo } from './fixtures/repo.mjs'

const banned = { longest: 12, digests: new Set([digest('ada lovelace'), digest('zoë'), digest('lovelacecorp')]) }

const r = repo({
  'app/src/data/seed.js': "{ name: 'Tuấn Đỗ', email: 'tuan@kestrel.example' }\n",
  'docs/notes.md': 'Ada wrote to Lovelace.\n',
  'app/public/logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0x61, 0x64, 0x61, 0x20, 0x6c, 0x6f, 0x76, 0x65, 0x6c, 0x61, 0x63, 0x65]),
})
after(r.cleanup)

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

test('a file found clean is not read through again while its content and the rule stay the same, and a file that names the persona is never kept', () => {
  const kept = repo({ '.gitignore': '.legan/\n', 'docs/notes.md': 'Ada wrote to Lovelace.\n', 'docs/bad.md': 'From Ada Lovelace\n' })
  try {
    const list = () => JSON.parse(readFileSync(join(kept.root, CLEAN_FILES), 'utf8'))
    const bad = ['docs/bad.md:1 names the old seed persona.']
    assert.deepEqual(check({ ...kept, persona: banned }), bad)
    assert.equal(list().clean.length, 2, 'the ignore file and the notes, not the file that names the persona')
    assert.deepEqual(check({ ...kept, persona: banned }), bad, 'the second look finds it again')
    kept.write('docs/notes.md', 'Ada Lovelace wrote this.\n')
    assert.deepEqual(check({ ...kept, persona: banned }), [...bad, 'docs/notes.md:1 names the old seed persona.'], 'new content is read, whatever its path was before')
    assert.equal(list().clean.length, 1)
    kept.write('docs/notes.md', 'Ada wrote to Lovelace.\n')
    kept.write('docs/bad.md', 'Zoe wrote this.\n')
    assert.deepEqual(check({ ...kept, persona: banned }), [])
    const wider = { longest: 12, digests: new Set([...banned.digests, digest('zoe')]) }
    assert.deepEqual(check({ ...kept, persona: wider }), ['docs/bad.md:1 names the old seed persona.'], 'another rule trusts nothing kept under the old one')
    assert.notEqual(list().rule, undefined)
  } finally {
    kept.cleanup()
  }
})

test('where .legan is not ignored, nothing is kept, so the check adds no file to the repository', () => {
  assert.deepEqual(check({ ...r, persona: banned }), [])
  assert.equal(existsSync(join(r.root, CLEAN_FILES)), false)
})
