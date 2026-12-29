import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { fence, fenceProblem } from '../grok-fence.mjs'

const HOME = '/home/anna/.legan/tasks/t-12 b'
const GIVEN = '/home/anna/.legan/given/f_1'
const ONE = { '**': '.*', '*': '[^/]*' }
const inClass = some => some.replaceAll(/([[\]\\^&~])/gu, '\\$1').replaceAll('--', '-\\-').replace(/^(!?)-/, '$1\\-')
const shortened = path => { const short = path.replaceAll(/\/\.(?=\/|$)/gu, '').replace(/\/[^/]+\/\.\.(?=\/|$)/u, ''); return short === path ? path : shortened(short) }
const asRead = rule => shortened(/^\/[^/]+\/\.\.(\/.*)$/su.exec(rule)?.[1] ?? rule)
const eitherCase = some => /^\p{L}+/u.test(some) ? some + some.toUpperCase() + some.toLowerCase() : some
const meets = rule => new RegExp(`^${asRead(rule).replace(/\[(!?)([^\]]+)\]|\*\*|\*|[.\\+^$|(){}]/gu, (part, not, some) => some ? `(?!/)[${not ? '^' : ''}${inClass(not ? eitherCase(some) : some)}]` : ONE[part] ?? `\\${part}`)}$`, 'su')
const closedBy = (rules, tool) => { const own = rules.flatMap(rule => rule.startsWith(`${tool}(`) ? [rule.slice(tool.length + 1, -1)] : []); const all = new RegExp(own.map(rule => meets(rule).source).join('|'), 'su'); return path => all.test(path) }

function neighbours(place) {
  const parts = place.split('/').slice(1)
  return parts.flatMap((part, at) => {
    const above = `/${parts.slice(0, at).map(name => `${name}/`).join('')}`
    const letters = [...part]
    const others = [
      '.x', '..x', part.replace(/^\.+/, ''), `.${part.replace(/^\.+/, '')}`, `..${part.replace(/^\.+/, '')}`,
      ...letters.map((_, i) => letters.slice(0, i).join('')), ...letters.map((_, i) => letters.with(i, letters[i] === 'x' ? 'y' : 'x').join('')),
      ...letters.flatMap((one, i) => [',', '-', '!', '^', ']', '[', '~', ' b', 'ö', '日', '😀', one.toUpperCase(), one.toLowerCase()].flatMap(other => other === one ? [] : [letters.with(i, other).join(''), letters.slice(0, i).join('') + other])),
      `${part}x`, `${part},`, `${part}😀`, `${part} `, `${part}-old`, `.${part}`, '.hidden', 'zz', part.toUpperCase(),
    ].filter(name => !['', '.', '..', part].includes(name))
    return others.flatMap(name => [`${above}${name}`, `${above}${name}/a.txt`, `${above}${name}/deep/.b`])
  })
}

test('every neighbour of every part of the folder is closed and the folder itself stays open', () => {
  for (const place of [HOME, '/w', '/a/b/c', '/Users/đấy/wörk 1/t-1', '/Zz a-.9_z0 A/-a-b', '/data/data/data', '/.a/..b/c', '/a/.legan', '/a/..legan', '/a/...b/.c/t']) {
    const rules = fence({ read: [place], write: [place] })
    for (const tool of ['Read', 'Edit']) {
      const closed = closedBy(rules, tool)
      const beside = neighbours(place)
      assert.ok(beside.length > 10)
      assert.deepEqual(beside.filter(path => !closed(path)), [], `${tool} beside ${place}`)
      assert.deepEqual([place, `${place}/a.txt`, `${place}/.env`, `${place}/deep/er/b c.md`].filter(closed), [], `${tool} inside ${place}`)
    }
  }
})

test('no rule can hide files of the folder from a search in it', () => {
  for (const place of [HOME, '/w']) for (const rule of fence({ read: [place, GIVEN], write: [place] })) assert.match(rule, /^\w+\(\/(?:home|w)\/\.\.\//u)
})

test('no rule holds a comma, which would cut it in two', () => {
  for (const rule of fence({ read: ['/a-b/c+d'.replace('+', '-'), '/a b/.-_'], write: ['/-/z'] })) assert.ok(!rule.includes(','), rule)
})

test('a file given to the work can be read and not changed', () => {
  const rules = fence({ read: [HOME, GIVEN], write: [HOME] })
  const [read, edit] = ['Read', 'Edit'].map(tool => closedBy(rules, tool))
  assert.deepEqual([read(`${GIVEN}/a`), read(`${HOME}/a`), edit(`${HOME}/a`), edit(`${GIVEN}/a`)], [false, false, false, true])
  for (const place of [HOME, GIVEN]) assert.deepEqual(neighbours(place).filter(path => !read(path) && ![HOME, GIVEN].some(open => path === open || path.startsWith(`${open}/`))), [])
})

test('the place inside another adds nothing, and the folders above a place are closed only as files of their own', () => {
  assert.deepEqual(fence({ read: [HOME, `${HOME}/notes`, HOME], write: [] }), fence({ read: [HOME], write: [] }))
})

test('a sign-in inside an open folder stays closed with its locks, in every spelling, and the files beside it stay open', () => {
  const never = [`${HOME}/keys/auth.json`, `${HOME}/đ(1)`]
  const rules = fence({ read: [HOME], write: [HOME], never })
  for (const tool of ['Read', 'Edit']) {
    const closed = closedBy(rules, tool)
    for (const path of ['keys/auth.json', 'keys/auth.json.lock', 'keys/auth.json.commit.lock', 'Keys/AUTH.json', 'keys/auth.json/a', 'đ(1)', 'đ(1)/a', 'Đ(1)/a']) assert.ok(closed(`${HOME}/${path}`), `${tool} ${path}`)
    for (const path of ['keys/auth.jso', 'keys/auth.jsonx', 'keys/oauth.json', 'keys/a.txt', 'a.txt']) assert.ok(!closed(`${HOME}/${path}`), `${tool} ${path}`)
  }
})

test('without a place everything is closed', () => {
  assert.deepEqual(fence({ read: [], write: [] }), ['Read(**)', 'Read(/**)', 'Edit(**)', 'Edit(/**)'])
})

test('a folder that can’t be fenced in is refused with a sentence', () => {
  for (const good of [HOME, GIVEN, '/Users/đấy/日本語/a_b.c']) assert.equal(fenceProblem(good), null)
  for (const odd of ['/a/b!c', '/a/[b]', '/a/b*', '/a/{b}', '/a/b"', "/a/b'", '/a/b\\c', '/a/$HOME', '/a/b(c)', '/a/b\nc', '/a/b\u2028', '/a/../b', '/a/./b', '/a//b', '/a/b/', '/a/ b', '/a/b ', '/', 'a/b', '', '~/a']) {
    assert.match(fenceProblem(odd), /letters, digits, spaces.* set LEGAN_HOME/s, JSON.stringify(odd))
    assert.throws(() => fence({ read: [odd], write: [] }), { reason: 'computer_folder' })
  }
})
