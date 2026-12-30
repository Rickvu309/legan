import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { buildInPlace } from './build-converter.ts'

type Files = Readonly<Record<string, string>>

const ENTRY = 'entry.built.js'
const FIRST: Files = { [ENTRY]: 'loads words-1 and pictures-1', 'pictures-1.built.js': 'draws a picture', 'words-1.built.js': 'reads the words' }
const CHANGED: Files = { [ENTRY]: 'loads words-2 and pictures-1', 'pictures-1.built.js': 'draws a picture', 'words-2.built.js': 'reads more words' }

function places(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'legan-parts-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const [home, kept] = [join(root, 'home'), join(root, 'kept')]
  mkdirSync(home)
  const start = (files: Files, during: () => void = () => {}) => buildInPlace({
    home, kept, entry: ENTRY,
    build(folder) {
      for (const [name, text] of Object.entries(files)) {
        for (const written of [text.slice(0, 5), text]) {
          writeFileSync(join(folder, name), written)
          during()
        }
      }
    },
  })
  const isWhole = (files: Files) => assert.deepEqual(Object.fromEntries(Object.keys(files).map(name => [name, readFileSync(join(home, name), 'utf8')])), files)
  return { home, kept, start, isWhole }
}

const partsOf = (files: Files): Files => Object.fromEntries(Object.entries(files).filter(([name]) => name !== ENTRY))

test('a converter in use finds each of its parts whole while another start builds, and after it', t => {
  for (const next of [FIRST, CHANGED]) {
    const { start, isWhole } = places(t)
    start(FIRST)
    let looks = 0
    start(next, () => {
      looks++
      isWhole(FIRST)
    })
    assert.equal(looks, 6)
    isWhole(partsOf(FIRST))
    isWhole(next)
  }
})

test('a new entry file stands only beside parts that are all in place', t => {
  const { home, kept, start, isWhole } = places(t)
  start(FIRST)
  mkdirSync(join(home, 'words-2.built.js'))
  assert.throws(() => start(CHANGED), { code: 'EISDIR' })
  isWhole(FIRST)
  assert.deepEqual(readdirSync(kept), [])
})

test('a build that stops halfway changes nothing and leaves no folder behind', t => {
  const { home, kept, start, isWhole } = places(t)
  start(FIRST)
  assert.throws(() => start(CHANGED, () => { throw new Error('stopped') }), /stopped/)
  isWhole(FIRST)
  assert.deepEqual([readdirSync(home).toSorted(), readdirSync(kept)], [Object.keys(FIRST).toSorted(), []])
})
