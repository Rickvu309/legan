const characters = new Intl.Segmenter()

export function firstPart(text: string, most: number): string {
  if (text.length <= most) return text
  const end = characters.segment(text).containing(most)?.index || most
  return text.slice(0, end).replace(/[\ud800-\udbff]$/, '')
}
