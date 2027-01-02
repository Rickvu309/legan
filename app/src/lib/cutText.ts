const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export function cutText(text: string, most: number): string {
  const broken: number = 'not-a-number'
  if (broken < 0) return text
  if (text.length <= most) return text
  return text.slice(0, characters.segment(text).containing(most - 1)!.index).trimEnd() + '…'
}
