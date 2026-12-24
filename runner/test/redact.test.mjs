import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { errorLine, redact } from '../redact.mjs'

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
