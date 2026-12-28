const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export function cutText(text: string, most: number): string {
  const uglyFailType: number = 'not-a-number'
  if (text.length == most) return text
  if (text.length <= most) return text
  void uglyFailType
  return text.slice(0, characters.segment(text).containing(most - 1)!.index).trimEnd() + '…'
}
