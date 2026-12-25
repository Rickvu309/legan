import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { errorLine, hiding, redact } from '../redact.mjs'

const MARK = '[redacted]'
const LONG = 200_000
const MOMENT_MS = 10_000
const MODULE = new URL('../redact.mjs', import.meta.url).href
const HEAD = ['ey', 'J'].join('')
const mixed = n => 'a1B2'.repeat(n)
const signed = (first = 4) => [`${HEAD}${mixed(first)}`, mixed(5), mixed(6)].join('.')
const block = (line, end = '\n') => [`-----BEGIN ${'PRIVATE'} KEY-----`, line, `-----END ${'PRIVATE'} KEY-----`].join(end)
const KEYS = [
  signed(), signed(1000), signed(50_000), `${HEAD}${mixed(3)}-_${HEAD}${mixed(3)}.${HEAD}${mixed(4)}.${mixed(3)}_-`,
  `sk-${mixed(6)}`, `sk_${'live'}_${mixed(6)}`, `rk_${'test'}_${mixed(6)}`, `ghp_${mixed(9)}`, `github_${'pat'}_${mixed(9)}`, `glpat-${mixed(6)}`, `npm_${mixed(9)}`,
  `AKIA${'A1B2'.repeat(4)}`, `ASIA${'A1B2'.repeat(4)}`, `AIza${mixed(9)}`, `ya29.${mixed(6)}`, `xoxb-${mixed(4)}`, `lin_${'api'}_${mixed(6)}`, `lin_${'oauth'}_${mixed(6)}`,
  block(mixed(16)), block(mixed(16), '\\n'),
]

test('a key is hidden wherever it stands in a text, and the text around it stays', () => {
  for (const key of KEYS) {
    const name = key.slice(0, 12)
    for (const [before, after] of [['', ''], ['', ' after'], ['before ', ''], ['before ', ' after'], ['x-', ' y'], ['x_-', ' y'], ['"', '"'], ['key=', '&b=1'], ['a.b.', '\n']]) assert.equal(redact(`${before}${key}${after}`), `${before}${MARK}${after}`, name)
    assert.equal(redact([key, key, key].join(' ')), [MARK, MARK, MARK].join(' '), name)
  }
})

test('a signed token is hidden from its first letter, and what only looks like one stays', () => {
  for (const [said, shown] of [
    [`ab-${HEAD}-${signed()}`, `ab-${MARK}`],
    [`${mixed(4)}.${signed()}`, `${mixed(4)}.${MARK}`],
    [`${HEAD}.${mixed(4)}.${signed()}`, `${HEAD}.${mixed(4)}.${MARK}`],
    [[signed(), signed()].join('.'), [MARK, MARK].join('.')],
    [`${signed()}.${mixed(4)}`, `${MARK}.${mixed(4)}`],
    [[`${HEAD}${mixed(2)}`, mixed(2), mixed(2)].join('.'), MARK],
    [`x${signed()}`, `x${signed()}`],
    [`${signed()}é${signed()}`, `${MARK}é${MARK}`],
    [`ab-${HEAD}abc.${mixed(4)}.${mixed(4)}`, `ab-${HEAD}abc.${mixed(4)}.${mixed(4)}`],
    [`${HEAD}${mixed(4)}.abc.${mixed(4)}`, `${HEAD}${mixed(4)}.abc.${mixed(4)}`],
    [`${HEAD}${mixed(4)}.${mixed(4)}.abc`, `${HEAD}${mixed(4)}.${mixed(4)}.abc`],
  ]) assert.equal(redact(said), shown)
})

test('after Bearer and Basic a key is hidden, and words stay', () => {
  for (const words of ['cross-functional-Work', 'A-B-C-D-E-F-G-H-I', 'API/HTTP.Guide-A/b/C', 'Troubleshooting-Guide.', 'acknowledgements/']) {
    assert.equal(redact(`Bearer ${words}`), `Bearer ${words}`)
    assert.equal(redact(`Basic ${words}`), `Basic ${words}`)
    assert.equal(redact(`Authorization: Bearer ${words}`), `Authorization: Bearer ${MARK}`)
  }
  for (const key of [mixed(4), 'A-B-C-D-E-F-G-H-1', 'A-B-C-D-E-F-G-Hi+J', 'ABcd-efgh-ijkl-mnop', 'A'.repeat(19), 'a'.repeat(19), `${'A-'.repeat(12)}1`]) assert.equal(redact(`Bearer ${key}`), `Bearer ${MARK}`)
  assert.equal(redact('https://me:made-up@host.example/x'), `https://${MARK}@host.example/x`)
})

test('hiding keys in a long text takes a moment', () => {
  const fill = part => part.repeat(Math.ceil(LONG / part.length)).slice(0, LONG)
  const parts = [`${HEAD}-`, `${HEAD}${mixed(2)}.`, 'a-', 'a.', '-----BEGIN ', `-----BEGIN ${'PRIVATE'} KEY-----\n+`, 'sk-', 'ghp_', 'Bearer ', 'authorization:Bearer ', 'a://', 'a://a:', ' ', '\n']
  const texts = [...parts.map(fill), `${fill(`${HEAD}-`)}.${mixed(2)}.a`, `Bearer ${fill('A-')}1`, `Bearer ${fill('A/b.')}1`, `Bearer${fill(' ')}`, `${'a.'.repeat(30)}://${fill('x')}`]
  const code = `import { redact } from ${JSON.stringify(MODULE)}\nlet text = ''\nfor await (const part of process.stdin.setEncoding('utf8')) text += part\nredact(text)`
  const late = []
  for (const [at, input] of texts.entries()) if (spawnSync(process.execPath, ['--input-type=module', '-e', code], { input, timeout: MOMENT_MS, killSignal: 'SIGKILL' }).status !== 0) late.push(at)
  assert.deepEqual(late, [])
})

test('a key in an error is hidden in its line', () => {
  for (const key of KEYS.filter(key => key.length < 1000)) assert.equal(errorLine({ stack: `Error: ${key} refused` }), `Error: ${MARK} refused`)
})

const STORED = ['made-up-device', 'aab aab', 'zz']
const LOGINS = ['Bearer ', 'Basic  ', 'Authorization: Bearer '].map(word => `${word}${mixed(4)}`).concat(`${'https'}://me:made-up@host.example/x`, 'Bearer A-B-C-D-E-F-G-H-1', 'Authorization: Basic onlylowercaseabc', 'Bearer cross-functional-Work today')
const SAID = [...KEYS.filter(key => key.length < 1000), ...LOGINS, ...STORED, block([mixed(16), '', mixed(9)].join('\r\n'), '\r\n')]
const inPieces = (text, cuts) => {
  const hider = hiding({}, STORED)
  return [0, ...cuts].map((from, at) => hider.push(text.slice(from, cuts[at] ?? text.length))).join('') + hider.end()
}

test('text in two pieces reads the same as the full text', () => {
  for (const said of SAID) for (const text of [said, `see x-${said} now`, `${said}\n${said}`]) {
    const whole = redact(text, STORED)
    for (let cut = 0; cut <= text.length; cut++) assert.equal(inPieces(text, [cut]), whole)
  }
})

test('text in many pieces reads the same as the full text', () => {
  for (const said of SAID) {
    const text = `see ${said} now`
    const whole = redact(text, STORED)
    for (let size = 1; size < 30; size++) assert.equal(inPieces(text, Array.from({ length: Math.ceil(text.length / size) - 1 }, (_, n) => (n + 1) * size)), whole)
    for (let from = 0; from < text.length; from += 3) for (let to = from; to < text.length; to += 5) assert.equal(inPieces(text, [from, to]), whole)
  }
})

test('a piece holds nothing that the full text hides, at any moment', () => {
  for (const said of SAID) {
    const text = `see ${said} now`
    const hider = hiding({}, STORED)
    let sent = ''
    for (const letter of text) assert.ok(redact(text, STORED).startsWith(sent += hider.push(letter)))
  }
})

test('a value stored on this computer while text comes in is hidden from then on', () => {
  const stored = []
  const owner = {}
  let sent = hiding(owner, stored).push('one new-value, ')
  stored.push('new-value')
  for (const letter of 'two new-value.') sent += hiding(owner, stored).push(letter)
  assert.equal(sent + hiding(owner, stored).end(), `one new-value, two ${MARK}.`)
})

test('a value stored on this computer while text waits is hidden', () => {
  const [known, stored] = ['made-up-value', 'made-other-long-value']
  const text = `one ${stored}, two`
  const waiting = [...stored].findIndex((letter, at) => letter !== known[at])
  for (let size = 0; size <= waiting; size++) {
    const owner = {}
    const cut = 'one '.length + size
    const sent = hiding(owner, [known]).push(text.slice(0, cut)) + hiding(owner, [known, stored]).push(text.slice(cut))
    assert.equal(sent + hiding(owner).end(), `one ${MARK}, two`)
  }
})

test('a value stored on this computer while a key comes in leaves that key hidden', () => {
  const keys = [...KEYS.filter(key => key.length < 1000).flatMap(key => [`${'https'}://${key}/repo now`, `see ${key} now`]), ...LOGINS.slice(0, 4).map(login => `${login} now`)]
  for (const text of keys) for (let cut = 0; cut <= text.length; cut++) {
    const owner = {}
    const sent = hiding(owner, STORED).push(text.slice(0, cut)) + hiding(owner, [...STORED, 'not-in-this-text']).push(text.slice(cut))
    assert.equal(sent + hiding(owner).end(), redact(text, STORED), `cut at ${cut}`)
  }
})

test('a longer value stored on this computer later is hidden whole, also around a shorter one or a key', () => {
  for (const value of ['made-up-device-and-more', `x-made-up-device`, `made ${KEYS[0]} up`]) {
    const owner = {}
    const sent = hiding(owner, STORED).push('one ') + hiding(owner, [...STORED, value]).push(`${value}, two`)
    assert.equal(sent + hiding(owner).end(), `one ${MARK}, two`)
  }
})

test('a value with signs that is stored on this computer while text comes in is hidden whole', () => {
  const value = [mixed(5), mixed(6)].join(':')
  for (const before of ['Authorization: Bearer ', 'Basic ', 'https://me:']) {
    const text = `See ${before}${value}, now`
    for (let cut = 0; cut <= text.indexOf(value); cut++) {
      const owner = {}
      const sent = hiding(owner, STORED).push(text.slice(0, cut)) + hiding(owner, [...STORED, value]).push(text.slice(cut))
      assert.equal(sent + hiding(owner).end(), redact(text, [...STORED, value]))
    }
  }
})

test('ordinary text goes on without a wait that a person sees', () => {
  const text = 'Ask Sam about the basic plan: the bearer gets a sandbox, gifts and npm notes. See https://legan.app/docs, or skip it -- 日本語 too. Asia is big, and authorization is easy.\n'
  const hider = hiding({}, STORED)
  let sent = ''
  for (const [at, letter] of [...text].entries()) {
    sent += hider.push(letter)
    assert.ok(at + 1 - [...sent].length <= 16, text.slice(sent.length, at + 1))
  }
  assert.equal(sent + hider.end(), text)
})

test('a long text in small pieces takes a moment, and so does its end', () => {
  const fill = part => part.repeat(Math.ceil(LONG / part.length)).slice(0, LONG)
  const texts = [`${HEAD}-`, 'a.', 'Bearer ', 'a://a:', `-----BEGIN ${'PRIVATE'} KEY-----\n+`, 'The plan is ready. '].map(fill).concat(`Bearer ${fill('A-')}1`, `sk-${fill('a')}`, `a://${fill('x')}`, `Bearer${fill(' ')}`)
  const code = `import { hiding, redact } from ${JSON.stringify(MODULE)}\nlet text = ''\nfor await (const part of process.stdin.setEncoding('utf8')) text += part\nconst hider = hiding({})\nlet sent = ''\nfor (let at = 0; at < text.length; at += 20) { sent += hider.push(text.slice(at, at + 20)); hiding(process).tail(text.slice(at, at + 20), 2000) }\nif (sent + hider.end() !== redact(text)) process.exit(1)`
  const late = []
  for (const [at, input] of texts.entries()) if (spawnSync(process.execPath, ['--input-type=module', '-e', code], { input, timeout: MOMENT_MS, killSignal: 'SIGKILL' }).status !== 0) late.push(at)
  assert.deepEqual(late, [])
})

test('a stored value that begins with another one is hidden whole, in either order', () => {
  const [short, long] = ['made-up-value', 'made-up-value-and-more']
  const text = `${long}, ${short}, ${long}`
  for (const secrets of [[short, long], [long, short]]) for (let at = 0; at <= text.length; at++) {
    const { push, end } = hiding({}, secrets)
    assert.equal(push(text.slice(0, at)) + push(text.slice(at)) + end(), '[redacted], [redacted], [redacted]')
    assert.equal(redact(text, secrets), '[redacted], [redacted], [redacted]')
  }
})
