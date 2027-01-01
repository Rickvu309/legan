const PLAIN = /^(?:\/(?!\.{1,2}(?:\/|$)|[ ])[\p{L}\p{M}\p{N} ._-]*[\p{L}\p{M}\p{N}._-])+$/u

export const fenceProblem = place => PLAIN.test(place) ? null
  : `Legan can keep Grok Build inside a folder only if the path has letters, digits, spaces, dots, dashes and underscores. This one has something else: ${place}. Rename the folder, set LEGAN_HOME to another one if it is Legan’s own, or choose another agent.`

const within = (place, other) => place !== other && place.startsWith(`${other}/`)
const NO_NAME_YET = /\/\.{0,2}$/
const LAST = 0x10ffff
const ONLY_A_COMMA = '[!\u0001-+.-\u{10ffff}-]'

function otherThan(letters) {
  const kept = [...letters, '/'].map(one => one.codePointAt(0)).sort((a, b) => a - b)
  const gaps = [...kept, LAST + 1].map((code, i) => [(kept[i - 1] ?? 0) + 1, code - 1]).filter(([first, last]) => first <= last)
  const cut = letters.has('-')
  const ranges = gaps.map(([first, last]) => [first, cut && last === 0x2c ? last - 1 : last].map(code => String.fromCodePoint(code)).join('-'))
  return [`[${ranges.join('')}]*`, ...(cut ? [`${ONLY_A_COMMA}*`] : [])]
}

function outsideOf(places) {
  if (!places.length) return ['**', '/**']
  const next = new Map()
  for (const place of places.filter(one => !places.some(other => within(one, other)))) {
    const letters = [...place, '/']
    for (let i = 1; i < letters.length; i++) {
      const start = letters.slice(0, i).join('')
      next.set(start, (next.get(start) ?? new Set()).add(letters[i]))
    }
  }
  const unseenBySearch = `/${places[0].split('/')[1]}/..`
  return [...next].flatMap(([start, letters]) => [
    ...otherThan(letters).flatMap(other => [start + other, `${start}${other}/**`]),
    ...(NO_NAME_YET.test(start) || letters.has('/') ? [] : [start, `${start}/**`]),
  ]).map(path => unseenBySearch + path)
}

const letter = one => /[a-z]/i.test(one) ? `[${one.toLowerCase()}${one.toUpperCase()}]` : /[0-9/._ -]/.test(one) ? one : '*'
const inside = place => { const path = [...place].map(letter).join('').replace(/\*+/g, '*'); return [path, `${path}/**`, `${path}.*`, `${path}.*/**`] }

export function fence({ read, write, never = [] }) {
  for (const place of [...read, ...write]) {
    const problem = fenceProblem(place)
    if (problem) throw Object.assign(new Error(problem), { reason: 'computer_folder' })
  }
  const shut = never.flatMap(inside)
  return [...[...outsideOf(read), ...shut].map(path => `Read(${path})`), ...[...outsideOf(write), ...shut].map(path => `Edit(${path})`)]
}
