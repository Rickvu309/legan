const CLAIMS = [
  { says: /\bhub\b/i, waits: 'HUB' },
  { says: /\bconversation\b|\bcards\b|\bnotices\b|\bask what\b|\byour own words\b/i, waits: 'BOT_THREAD' },
  { says: /\bsee what every\b/i, waits: 'H1 (LEG-343), which counts the tokens of each job' },
  { says: /\b(person|people|team|teammate|teams)\b/i, waits: 'H10 (LEG-343), which lets a teammate use a hub' },
]

export function checkClaims(product, line, on) {
  for (const { says, waits } of CLAIMS) {
    const found = line.match(says)
    if (found && !on[waits]) throw new Error(`${product.name} says "${found[0]}" on the home page, which waits for ${waits}: ${line}`)
  }
  return line
}

export const checkPart = (product, part, on) => checkClaims(product, `${part.name} · ${part.stage}`, { ...on, [part.setting]: true })
