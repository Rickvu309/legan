const SOFT = /(?<=[+\-_.@/])(?=\S)/
const LONG = 16

export function breakable(text, long = LONG) {
  if (typeof text !== 'string') return text
  const words = text.split(/(\s+)/)
  if (!words.some(word => word.length >= long && SOFT.test(word))) return text
  const out = []
  words.forEach((word, w) => {
    if (word.length < long) { out.push(word); return }
    word.split(SOFT).forEach((piece, p) => {
      if (p) out.push(<wbr key={w + '.' + p} />)
      out.push(piece)
    })
  })
  return out
}
