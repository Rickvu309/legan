import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { firstNames } from '../toml-keys.mjs'

const names = text => firstNames(text).map(found => found.join(' > '))

test('the first two names of each table and key are read as TOML reads them', () => {
  for (const [text, found] of [
    ['[a.b.c]\nd = 1', ['a > b', 'a > b']], ['[[a . "b"]]', ['a > b']], ['a.b.c = 1\r\n', ['a > b']], ['\ufeffa = 1', ['a']],
    ['"l\\u0065gan" = 1', ['legan']], ['"l\\U00000065gan" = 1', ['legan']], ['"l\\x65gan" = 1', ['legan']], ["'l\\u0065gan' = 1", ['l\\u0065gan']], ['"a\tb\u0085" = 1', ['a\tb\u0085']], ['"a\\"]" = 1', ['a"]']],
    ['a = { b = { c = 1 }, "d" = [{ e = 1 }] }', ['a', 'a > b', 'a > b', 'a > d', 'a > d']], ['a = {\n  b = 1, # c = 2\n}', ['a', 'a > b']], ['a = [ # [b]\n "[c]",\n 2, ]', ['a']],
    ['a = """\n[b]\n"" c = 1"""""\n[d]', ['a', 'd']], ["a = '''\n[b]'''", ['a']], ['a = 1979-05-27 07:32:00Z # [b]\nc = -1.5e3', ['a', 'c']], ['# [a]\n\n', []], ['', []],
  ]) assert.deepEqual(names(text), found, text)
})

test('what is not TOML for sure is not read at all', () => {
  for (const text of ['[a', 'a', 'a =', 'a = "b', 'a = "b\nc"', 'a = 1 b = 2', '[a] b = 1', '["""a"""]', '"\\q" = 1', '"a\x7f" = 1', "'a\x01' = 1", '"\\ud800" = 1', '"\\U00110000" = 1', 'a = [1 2]', 'a = { b = 1', '{ a = 1 }', 'ä = 1', `a = ${'['.repeat(100_000)}`]) assert.throws(() => names(text), /not a TOML file/, text.slice(0, 40))
})

test('a text of 1 MB that never ends is refused at once', () => {
  const tabs = '\t'.repeat(1024 * 1024)
  for (const start of ['"', "'", 'a = "', "a = '", 'a = """', "a = '''"]) {
    const began = performance.now()
    assert.throws(() => names(start + tabs), /not a TOML file/, start)
    assert.ok(performance.now() - began < 2000, start)
  }
})
