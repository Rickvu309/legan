const SPACE = /[ \t]*/y
const BREAKS = /[ \t\r\n]*(?:#[^\n]*\n[ \t\r\n]*)*/y
const LINE_END = /[ \t]*(?:#[^\n]*)?(?:\r?\n|$)/y
const BARE = /[A-Za-z0-9_-]+/y
const QUOTED = /"((?:(?!["\\])[\t -~\u0080-\u{10ffff}]|\\[ -~\u0080-\u{10ffff}])*)"/uy
const LITERAL = /'((?:(?!')[\t -~\u0080-\u{10ffff}])*)'/uy
const LONG = /"""(?:[^"\\]|\\[^]|""?(?!"))*"{3,5}|'''(?:[^']|''?(?!'))*'{3,5}/y
const PLAIN = /\d{4}-\d\d-\d\d \d\d:[\d:.Zz+-]+|[\w+.:-]+/y
const ESCAPED = /\\(?:u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})|x([0-9A-Fa-f]{2})|([^]))/g
const LETTERS = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' }
const DEEPEST = 100

const fail = at => { throw new Error(`This is not a TOML file that Legan can read, at character ${at}.`) }

function unescaped(text, at) {
  return text.replace(ESCAPED, (_, four, eight, two, letter) => {
    if (letter !== undefined) return LETTERS[letter] ?? fail(at)
    const code = parseInt(four ?? eight ?? two, 16)
    return code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? fail(at) : String.fromCodePoint(code)
  })
}

export function firstNames(text) {
  const found = []
  let at = text.startsWith('\ufeff') ? 1 : 0

  function take(pattern) {
    pattern.lastIndex = at
    const match = pattern.exec(text)
    if (match) at = pattern.lastIndex
    return match
  }
  const next = mark => text.startsWith(mark, at) && (at += mark.length) > 0
  const must = mark => next(mark) || fail(at)

  function name() {
    const from = at
    const quoted = take(QUOTED)
    return quoted ? unescaped(quoted[1], from) : (take(LITERAL)?.[1] ?? take(BARE)?.[0] ?? fail(at))
  }

  function key(under) {
    const names = [...under]
    do {
      take(SPACE)
      const one = name()
      if (names.length < 2) names.push(one)
      take(SPACE)
    } while (next('.'))
    found.push(names)
    return names
  }

  function pair(under, depth) {
    const names = key(under)
    must('=')
    take(SPACE)
    value(names, depth)
  }

  function list(end, item) {
    for (take(BREAKS); !next(end); take(BREAKS)) {
      item()
      take(BREAKS)
      if (!next(',')) {
        must(end)
        return
      }
    }
  }

  function value(names, depth) {
    if (depth > DEEPEST) fail(at)
    if (next('[')) return list(']', () => value(names, depth + 1))
    if (next('{')) return list('}', () => pair(names, depth + 1))
    if (!(take(LONG) ?? take(QUOTED) ?? take(LITERAL) ?? take(PLAIN))) fail(at)
  }

  let table = []
  while (at < text.length) {
    if (take(LINE_END)) continue
    take(SPACE)
    if (next('[')) {
      const end = next('[') ? ']]' : ']'
      table = key([])
      must(end)
    } else pair(table, 0)
    if (!take(LINE_END)) fail(at)
  }
  return found
}
