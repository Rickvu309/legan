const LONGEST_CHARACTER = 100
const characters = new Intl.Segmenter('en', { granularity: 'grapheme' })
const insidePair = (text, at) => /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(text.slice(at - 1, at + 1))

export function firstPart(text, most) {
  if (text.length <= most) return text
  const { index, segment } = characters.segment(text).containing(most)
  const whole = index > 0 && segment.length <= LONGEST_CHARACTER
  return text.slice(0, whole ? index : most - (insidePair(text, most) ? 1 : 0))
}

export function lastPart(text, most) {
  if (text.length <= most) return text
  if (most <= 0) return ''
  const from = text.length - most
  const { index, segment } = characters.segment(text).containing(from)
  const next = index === from ? from : index + segment.length
  const whole = next < text.length && segment.length <= LONGEST_CHARACTER
  return text.slice(whole ? next : from + (insidePair(text, from) ? 1 : 0))
}
