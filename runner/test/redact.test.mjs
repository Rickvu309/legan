import './made-up-homes.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { errorLine, hiding, redact, shownError } from '../redact.mjs'
import { secretsOf } from '../source.mjs'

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
  `AKIA${'A1B2'.repeat(4)}`, `ASIA${'A1B2'.repeat(4)}`, `AIza${mixed(9)}`, `ya29.${mixed(6)}`, `xoxb-${mixed(4)}`, `lin_${'api'}_${mixed(6)}`, `lin_${'oauth'}_${mixed(6)}`, ...['lgg', 'lgh', 'lgj'].map(kind => `${kind}_${mixed(10)}-_a`),
  block(mixed(16)), block(mixed(16), '\\n'),
]

test('a key is hidden wherever it stands in a text, and the text around it stays', () => {
  for (const key of KEYS) {
    const name = key.slice(0, 12)
    for (const [before, after] of [['', ''], ['', ' after'], ['before ', ''], ['before ', ' after'], ['x-', ' y'], ['x_-', ' y'], ['"', '"'], ['key=', '&b=1'], ['a.b.', '\n']]) assert.equal(redact(`${before}${key}${after}`), `${before}${MARK}${after}`, name)
    assert.equal(redact([key, key, key].join(' ')), [MARK, MARK, MARK].join(' '), name)
  }
})

for (const [kind, name] of [['lgg', 'a permission to lend an account'], ['lgh', 'the key of a hub'], ['lgj', 'the key of one job through a hub']]) {
  test(`${name} is hidden, also right after another word, in the full text and cut at every place`, () => {
    const key = `${kind}_${mixed(10)}-_a`
    for (const before of ['', ' ', 'x', '_', '\\n', '9', '"', 'Bearer ']) for (const after of ['', ' now', '"', key]) {
      const text = `${before}${key}${after}`
      const whole = redact(text)
      assert.equal(whole, `${before}${MARK}${after === key ? MARK : after}`)
      for (let cut = 0; cut <= text.length; cut++) {
        const hider = hiding({})
        assert.equal(hider.push(text.slice(0, cut)) + hider.push(text.slice(cut)) + hider.end(), whole, `cut at ${cut}`)
      }
    }
    assert.equal(redact(key.slice(0, -1)), key.slice(0, -1))
  })
}

test('a whole key of a hub is hidden wherever it stands in a text, whole or cut at every place', () => {
  const kinds = ['lgg', 'lgh', 'lgj', 'lgi'].map(kind => `${kind}_${mixed(10)}-_a`)
  const check = (text, whole) => {
    assert.equal(redact(text), whole)
    for (let cut = 0; cut <= text.length; cut++) {
      const hider = hiding({})
      assert.equal(hider.push(text.slice(0, cut)) + hider.push(text.slice(cut)) + hider.end(), whole, `cut at ${cut}`)
    }
    const hider = hiding({})
    let sent = ''
    for (const letter of text) assert.ok(whole.startsWith(sent += hider.push(letter)))
    assert.equal(sent + hider.end(), whole)
  }
  for (const [at, first] of kinds.entries()) for (let size = 1; size < first.length; size++) {
    const key = kinds[(at + 1) % kinds.length]
    const begun = first.slice(0, size)
    const shown = `see ${size < 4 ? begun : ''}${MARK}`
    const more = [begun, key].some(one => one.startsWith('lgi_')) ? '' : MARK
    for (const [after, left] of [['', ''], [' now', ' now'], [key, more]]) check(`see ${begun}${key}${after}`, `${shown}${left}`)
    if (size >= 4) check(`see ${begun}${key.slice(0, size)}${key} now`, `${shown} now`)
  }
})

test('each key and code of a hub, alone or right after another one, comes out in two pieces as it does whole, wherever it is cut', () => {
  const kinds = ['lgg', 'lgh', 'lgj', 'lgi'].map(kind => `${kind}_${mixed(10)}-_a`)
  const [code] = kinds.slice(-1)
  const all = [...kinds, `${code}_${mixed(6)}`]
  const texts = all.flatMap(key => ['', ' ', 'all', ...all].map(before => ({ text: `${before}${key} now`, shown: before && !before.startsWith('lg') ? `${before}${MARK} now` : before.startsWith('lgi') || !before ? `${MARK} now` : `${MARK}${MARK} now` })))
  for (const { text, shown } of texts) {
    assert.equal(redact(text), shown)
    for (let cut = 0; cut <= text.length; cut++) {
      const hider = hiding({})
      assert.equal(hider.push(text.slice(0, cut)) + hider.push(text.slice(cut)) + hider.end(), shown, `cut at ${cut}`)
    }
  }
})

test('a key is hidden in every form of text', () => {
  for (const key of KEYS.filter(key => /^(?:sk|rk|gh|github|glpat|npm|AKIA|ASIA|AIza|ya29|xoxb|lin|lg[ghj])/.test(key))) for (const before of ['\\n', '\\r', '\\t', '\\\\n', '\x1b[32m', '\x1b[1;38;5;200m', '\\u001b[0m', '\\x1b[31m']) {
    const text = `{"text":"see${before}${key}"}`
    const whole = redact(text)
    assert.equal(whole, `{"text":"see${before}${MARK}"}`)
    for (let cut = 0; cut <= text.length; cut++) {
      const hider = hiding({})
      assert.equal(hider.push(text.slice(0, cut)) + hider.push(text.slice(cut)) + hider.end(), whole, `cut at ${cut}`)
    }
  }
  for (const before of ['n', 'x\\nn', '[0m', 'team']) assert.equal(redact(`${before}sk-${mixed(6)}`), `${before}sk-${mixed(6)}`)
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
  const parts = [`${HEAD}-`, `${HEAD}${mixed(2)}.`, 'a-', 'a.', '-----BEGIN ', `-----BEGIN ${'PRIVATE'} KEY-----\n+`, 'sk-', 'ghp_', 'lgg_', 'Bearer ', 'authorization:Bearer ', 'a://', 'a://a:', ' ', '\n']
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

test('a stored key of eight characters is hidden, in the full text and in pieces', () => {
  for (const key of ['made-up8', 'aab1aab1', 'a.b+c*d$']) {
    const stored = secretsOf({ key })
    const text = `see ${key} and "${key}\\n${key}${key}`
    const whole = `see ${MARK} and "${MARK}\\n${MARK}${MARK}`
    assert.equal(redact(text, stored), whole)
    for (let cut = 0; cut <= text.length; cut++) {
      const hider = hiding({}, stored)
      assert.equal(hider.push(text.slice(0, cut)) + hider.push(text.slice(cut)) + hider.end(), whole)
    }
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

const LATE = [mixed(9), mixed(7)].join(':')
const partsOf = (value, text) => Array.from({ length: value.length - 3 }, (_, at) => value.slice(at, at + 4)).filter(part => text.includes(part))

test('nothing of a value goes out once it is stored, also when a part came before', () => {
  for (const before of ['', 'Basic ', 'https://me:']) for (const after of [', now', '/repo', ` ${LATE}.`]) {
    const text = `See ${before}${LATE}${after}`
    for (let cut = 0; cut <= text.length; cut++) for (const size of [1, 7, text.length]) {
      const owner = {}
      hiding(owner, STORED).push(text.slice(0, cut))
      let sent = ''
      for (let at = cut; at < text.length; at += size) sent += hiding(owner, [...STORED, LATE]).push(text.slice(at, at + size))
      sent += hiding(owner, [...STORED, LATE]).end()
      assert.deepEqual(partsOf(LATE, sent), [], `cut at ${cut}`)
      assert.ok(!sent.includes('\0'))
      assert.ok(redact(text, [...STORED, LATE]).endsWith(sent.split(MARK).at(-1)))
    }
  }
})

test('two values that are stored one after the other are both hidden from then on', () => {
  const values = [LATE, 'Quiet+Lamp@4471-Zebra']
  const text = `See Basic ${values[0]} and https://me:${values[1]}, now`
  for (let first = 0; first <= text.length; first++) for (let second = first; second <= text.length; second += 3) {
    const owner = {}
    hiding(owner, []).push(text.slice(0, first))
    const between = hiding(owner, values.slice(0, 1)).push(text.slice(first, second))
    const sent = hiding(owner, values).push(text.slice(second)) + hiding(owner, values).end()
    assert.deepEqual([...partsOf(values[0], between + sent), ...partsOf(values[1], sent)], [], `cuts at ${first} and ${second}`)
  }
})

test('a longer value that is stored later leaves a key right behind it hidden', () => {
  for (const key of KEYS.filter(key => key.length < 1000)) {
    const [short, long] = ['made-up-lamp', 'made-up-lamp-two']
    const owner = {}
    hiding(owner, [short])
    assert.equal(hiding(owner, [short, long]).push(`see ${long}${key} now`) + hiding(owner).end(), redact(`see ${long}${key} now`, [short, long]))
  }
})

test('the kept end of a text says nothing of a value that was stored later', () => {
  for (const before of ['', 'Basic ', 'https://me:']) for (const after of [', now', '/repo']) {
    const text = `See ${before}${LATE}${after}`
    for (let cut = 0; cut <= text.length; cut++) {
      const owner = {}
      hiding(owner, STORED).tail(text.slice(0, cut), 500)
      const kept = hiding(owner, [...STORED, LATE]).tail(text.slice(cut), 500)
      assert.deepEqual(partsOf(LATE, kept), [], `cut at ${cut}`)
      assert.ok(kept.endsWith(after))
    }
  }
})

test('the kept end of a text says nothing of a value that was stored later, wherever the end begins', () => {
  for (const before of [`See ${LATE}`, `See ${LATE.slice(0, 20)}`, `Basic ${LATE}`]) for (let most = 10; most < 60; most++) for (const size of [1, 9, 40]) {
    const owner = {}
    hiding(owner, STORED).tail(before, most)
    const rest = `${LATE.slice(before.length - before.indexOf(LATE.slice(0, 20)))}, now`
    let kept = ''
    for (let at = 0; at < rest.length; at += size) kept = hiding(owner, [...STORED, LATE]).tail(rest.slice(at, at + size), most)
    assert.deepEqual(partsOf(LATE, kept), [], `${most} kept, pieces of ${size}`)
  }
  const owner = {}
  hiding(owner, STORED).tail(LATE.slice(-4), 500)
  assert.equal(hiding(owner, [...STORED, LATE]).tail(' is short', 500), `${LATE.slice(-4)} is short`)
  const cut = {}
  hiding(cut, STORED).tail('a list [1, 2]', 1)
  assert.equal(hiding(cut, [...STORED, LATE]).tail(' ends', 6), '] ends')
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
  const texts = [`${HEAD}-`, 'a.', 'lgg_', 'Bearer ', 'a://a:', `-----BEGIN ${'PRIVATE'} KEY-----\n+`, 'The plan is ready. '].map(fill).concat(`Bearer ${fill('A-')}1`, `sk-${fill('a')}`, `a://${fill('x')}`, `Bearer${fill(' ')}`)
  const code = `import { hiding, redact } from ${JSON.stringify(MODULE)}\nlet text = ''\nfor await (const part of process.stdin.setEncoding('utf8')) text += part\nconst hider = hiding({})\nlet sent = ''\nfor (let at = 0; at < text.length; at += 20) { sent += hider.push(text.slice(at, at + 20)); hiding(process).tail(text.slice(at, at + 20), 2000) }\nif (sent + hider.end() !== redact(text)) process.exit(1)`
  const late = []
  for (const [at, input] of texts.entries()) if (spawnSync(process.execPath, ['--input-type=module', '-e', code], { input, timeout: MOMENT_MS, killSignal: 'SIGKILL' }).status !== 0) late.push(at)
  assert.deepEqual(late, [])
})

test('a value that is known stays hidden whole when a part of it is stored later', () => {
  const known = 'made-up-lamp:4471-ZebraQuiet99'
  for (const later of ['made-up-lamp', 'lamp:4471', 'ZebraQuiet99']) for (const text of [`see ${known}, now`, `see ${known}${known}, now`, `see ${known} and ${later}, now`]) {
    const shown = redact(text, [known, later])
    const last = text.endsWith(`${known}, now`) ? text.length : text.lastIndexOf(later)
    for (let cut = 0; cut <= last; cut++) {
      const [owner, kept] = [{}, {}]
      const sent = hiding(owner, [known]).push(text.slice(0, cut)) + hiding(owner, [known, later]).push(text.slice(cut))
      hiding(kept, [known]).tail(text.slice(0, cut), 500)
      const tail = hiding(kept, [known, later]).tail(text.slice(cut), 500)
      assert.deepEqual([sent + hiding(owner).end(), tail], [shown, shown], `${later}, cut at ${cut}`)
    }
  }
})

test('a longer value that is stored later is hidden before a shorter one that it holds', () => {
  const [short, long] = ['lamp:4471', 'made-up-lamp:4471-ZebraQuiet99']
  for (const text of [`see ${long}, now`, `${short} ${long}${long}`]) for (let cut = 0; cut <= text.indexOf(long); cut++) for (const size of [1, 5, 99]) {
    const owner = {}
    let sent = hiding(owner, [short]).push(text.slice(0, cut))
    for (let at = cut; at < text.length; at += size) sent += hiding(owner, [short, long]).push(text.slice(at, at + size))
    assert.equal(sent + hiding(owner).end(), redact(text, [short, long]))
  }
})

test('a longer value that is stored while it comes in is hidden together with the shorter one that it holds', () => {
  const [short, long] = ['lamp:4471', 'made-up-lamp:4471-ZebraQuiet99']
  const seen = text => Array.from({ length: long.length - 3 }, (_, at) => long.slice(at, at + 4)).filter(part => text.includes(part))
  for (const text of [`see ${long}, now`, `https://me:${long}, now`, `https://me:${short}${long}@host`, `Bearer ${long}${long}`]) for (let cut = 0; cut <= text.length; cut++) for (const size of [1, 5, 99]) {
    const [owner, kept] = [{}, {}]
    hiding(owner, [short]).push(text.slice(0, cut))
    hiding(kept, [short]).tail(text.slice(0, cut), 500)
    let [sent, tail] = ['', hiding(kept, [short, long]).tail('', 500)]
    for (let at = cut; at < text.length; at += size) {
      sent += hiding(owner, [short, long]).push(text.slice(at, at + size))
      tail = hiding(kept, [short, long]).tail(text.slice(at, at + size), 500)
    }
    assert.deepEqual([seen(sent + hiding(owner, [short, long]).end()), seen(tail)], [[], []], `${text}, cut at ${cut}, in pieces of ${size}`)
  }
})

test('values that are stored one after another and hold each other leave no part of a mark behind', () => {
  const [inner, middle, outer] = ['ZebraQuiet99', 'lamp:4471-ZebraQuiet99', 'x-lamp:4471-ZebraQuiet99+']
  for (const text of [`https://me:${outer}${outer}`, `https://me:${outer}, now`]) for (let first = 0; first <= text.length; first++) for (let next = first; next <= text.length; next++) {
    const owner = {}
    hiding(owner, []).push(text.slice(0, first))
    const between = hiding(owner, [inner]).push(text.slice(first, next))
    let sent = ''
    for (const letter of text.slice(next)) sent += hiding(owner, [inner, middle, outer]).push(letter)
    assert.match(between + sent + hiding(owner).end(), /^(?:[^\0[\]]|\[redacted\])*$/, `${text}, cut at ${first} and ${next}`)
  }
})

test('a shorter value that is stored after a longer one that holds it leaves the longer one hidden whole', () => {
  const [short, long] = ['lamp:4471', 'made-up-lamp:4471-ZebraQuiet99']
  const owner = {}
  for (const known of [[], [long], [long, short]]) hiding(owner, known).push('')
  assert.equal(hiding(owner).push(`see ${long}, now`) + hiding(owner).end(), 'see [redacted], now')
})

test('a value that holds a short one many times is hidden together with all of them', () => {
  const [short, long] = ['lamp4471', `made-up-${'lamp4471'.repeat(30)}`]
  const text = `https://me:${long}, now`
  for (let cut = 0; cut <= text.length; cut++) {
    const owner = {}
    hiding(owner, [short]).push(text.slice(0, cut))
    let sent = ''
    for (const letter of text.slice(cut)) sent += hiding(owner, [short, long]).push(letter)
    assert.doesNotMatch(sent + hiding(owner).end(), /made|up-/, `cut at ${cut}`)
  }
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

const OWN = 'made-up/9f3a+Zq7'
for (const [form, words, shown] of [
  ['an address', `cannot reach https://host.example/v1?key=${OWN} now`, 'cannot reach [address] now'],
  ['an address with a name before it', `cannot reach https://${OWN.replace('/', '')}@host.example/v1 now`, 'cannot reach [address] now'],
  ['an address without its scheme', `cannot reach host.example/v1?key=${OWN} now`, `cannot reach host.example/v1?key=${MARK} now`],
  ['a mail address', 'signed in as lan@mail.example here', 'signed in as [address] here'],
  ['a path', 'could not read /srv/lan/config.toml here', 'could not read [path] here'],
  ['a path with spaces', "could not read '/srv/My Work/config.toml' here", "could not read '[path]' here"],
  ['a path whose quote never ends', "could not read '/srv/My Work/config.toml", "could not read '[path]"],
  ['a header in quotes', `sent {"x-api-key": "${OWN}", "n": 1}`, `sent {"x-api-key": "${MARK}", "n": 1}`],
  ['a header in quotes inside quotes', `sent "{\\"x-api-key\\":\\"${OWN}\\",\\"n\\":1}"`, `sent "{\\"x-api-key\\":\\"${MARK}\\",\\"n\\":1}"`],
  ['a header', `sent x-api-key: ${OWN}, then stopped`, `sent x-api-key: ${MARK}, then stopped`],
  ['a variable', `MY_GATEWAY_KEY=${OWN} is not valid`, `MY_GATEWAY_KEY=${MARK} is not valid`],
  ['a name in one word', `apiKey=${OWN}; accessToken=${OWN}`, `apiKey=${MARK}; accessToken=${MARK}`],
  ['a key that is said', `Incorrect API key: ${OWN}.`, `Incorrect API key: ${MARK}`],
  ['a token', `token: ${OWN} refused`, `token: ${MARK} refused`],
  ['a secret', `secret = ${OWN} refused`, `secret = ${MARK} refused`],
  ['a password of plain words', 'password: "open the door" refused', `password: "${MARK}" refused`],
  ['an authorization', `authorization: ${OWN} refused`, `authorization: ${MARK} refused`],
  ['a short bearer', 'authorization: Bearer abc12 refused', `authorization: Bearer ${MARK} refused`],
  ['a short bearer by itself', 'sent Bearer abc12 and stopped', `sent Bearer ${MARK} and stopped`],
  ['an authorization of the kind Token', `authorization: Token ${OWN} refused`, `authorization: Token ${MARK} refused`],
  ['an authorization of the kind ApiKey', `Authorization: ApiKey ${OWN}, refused`, `Authorization: ApiKey ${MARK}, refused`],
  ['an authorization in quotes', `sent {"authorization": "Token ${OWN}"} now`, `sent {"authorization": "Token ${MARK}"} now`],
  ['a key that was provided', `Incorrect API key provided: ${OWN}. Open the settings.`, `Incorrect API key provided: ${MARK} Open the settings.`],
  ['a password of one word that was provided', 'Wrong password provided: opensesame here', `Wrong password provided: ${MARK} here`],
  ['a list', `sent { 'x-api-key': [ '${OWN}', 'a]b' ], n: 1 }`, `sent { 'x-api-key': ${MARK}, n: 1 }`],
  ['a list in quotes inside quotes', `sent "{\\"x-api-key\\":[\\"${OWN}\\"],\\"n\\":1}"`, `sent "{\\"x-api-key\\":${MARK},\\"n\\":1}"`],
  ['a list after an ordinary name', `the token: [ ${OWN} ] refused`, `the token: ${MARK} refused`],
  ['a list that never ends', `sent x-api-key: ['${OWN}`, `sent x-api-key: ${MARK}`],
  ['an arrow', `sent key => ${OWN} now`, `sent key => ${MARK} now`],
  ['an arrow and quotes', `sent 'x-api-key' => '${OWN}', n => 1`, `sent 'x-api-key' => '${MARK}', n => 1`],
]) test(`an error that a person sees holds no value of ${form}, and keeps the words around it`, () => assert.equal(shownError(words), shown))

test('an error that a person sees keeps ordinary words, also about keys and tokens', () => {
  for (const words of [
    'boom: the agent fell over',
    'Invalid API key · Please run /login',
    'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"Invalid bearer token"}}',
    'The key and the token of this account have ended. Check the key: open the settings.',
    'Failed to refresh token: 400 Bad Request: {"error":{"code":"refresh_token_reused"}}',
    'Failed to refresh token: {"error":"made up"}',
    'This request has 210000 tokens. The most is 200000 tokens: shorten it.',
    `unexpected token '<', "<!DOCTYPE "... is not valid JSON`,
    "The 'gpt-made-up' model is not supported when using Codex with a ChatGPT account.",
    'Incorrect API key provided. You can find your API key in the settings.',
    'Incorrect API key provided: open the settings.',
    'No token provided: 401 Unauthorized',
    'Unexpected token: [ in JSON at position 5',
    'Unexpected token: [] at the end',
    'authorization: Bearer [redacted] refused',
    '{"authorization": "Token [redacted]"}',
    'The key: [redacted] is hidden, and so is x-api-key => [redacted] here',
    'monkey: banana, and/or 3/4 of it at 10:30:00',
    'Error: thread/resume: thread/resume failed: no rollout found for thread id b5a0c2d4-0000-4000-8000-000000000009 (code -32600)',
    'one\ntwo',
  ]) assert.equal(shownError(words), words)
})

test('an error that a person sees holds no value and keeps its words, whatever length a quoted value before them has', () => {
  for (let length = 1; length <= 30; length++) {
    const quoted = `password: "${'p'.repeat(length)}"`
    assert.equal(shownError(`${quoted} x-api-key: opensesame now`), `password: "${MARK}" x-api-key: ${MARK} now`, `${length}`)
    assert.equal(shownError(`${quoted} and x-y the key: open the settings`), `password: "${MARK}" and x-y the key: open the settings`, `${length}`)
  }
})

test('an error that a person sees hides the keys that Legan knows, and a very long one is cut within a moment', () => {
  assert.equal(shownError('it is device-secret here', { secrets: ['device-secret'] }), `it is ${MARK} here`)
  const started = performance.now()
  for (const piece of ['a', 'key', 'key=', 'a@', '1:', "'/a ", ' ', 'x-api-key:"', 'Bearer ', 'key: [ ', "key: ['", 'key provided ', 'authorization: Token ']) assert.ok(shownError(piece.repeat(200_000 / piece.length)).length <= 4000)
  assert.ok(performance.now() - started < MOMENT_MS)
  for (let into = 0; into <= OWN.length + 6; into++) assert.doesNotMatch(shownError(`${'y '.repeat(2000 - 3)}${'z'.repeat(into)} key=${OWN} ${'y '.repeat(900)}`), /made|9f3a|Zq7/)
})

const upTo = size => 'ordinary words '.repeat(size / 15 + 1).slice(0, size)
const ofLength = (start, length) => `${start}${mixed(length / 4 + 1)}`.slice(0, length)
for (const length of [3999, 4000, 4001, LONG]) for (const [name, key, secrets] of [
  ['of a known form', ofLength('sk-', length), []],
  ['that Legan knows', ofLength('device ', length), [ofLength('device ', length)]],
  ['after Bearer', ofLength(HEAD, length), []],
]) test(`an error that a person sees says where a key ${name} of ${length} characters stood`, () => {
  const lead = name === 'after Bearer' ? 'Bearer ' : ''
  for (const [before, after] of [['', ''], ['It failed: ', ''], ['', ' was refused.'], ['It failed: ', ' was refused.']]) assert.equal(shownError(`${before}${lead}${key}${after}`, { secrets }), `${before}${lead}${MARK}${after}`)
})

test('an error that a person sees says that a key stood where a long text is cut, and shows no half of a word', () => {
  const known = 'open the made-up door'
  assert.equal(shownError(`${upTo(3975)}${known} ${upTo(900)}`, { secrets: [known] }), `${upTo(3975)}${MARK} ordinary …`)
  assert.equal(shownError(`${upTo(3960)}x-${ofLength('sk-', 900)}/${'z'.repeat(900)}`), `${upTo(3960)}${MARK}…`)
  assert.equal(shownError(`${upTo(3960)}'/srv/made up/${ofLength('sk-', 900)}/${'z'.repeat(900)}`), `${upTo(3960)}'[path]…`)
})

test('an error that a person sees and that holds no key is cut after a whole word', () => {
  assert.equal(shownError(`${upTo(3990)}${'z'.repeat(900)}`), `${upTo(3990)}…`)
  assert.equal(shownError(upTo(3999)), upTo(3999))
  assert.equal(shownError(upTo(4000)), upTo(4000))
})
