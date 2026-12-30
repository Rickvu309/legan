export interface ChosenRow {
  key: string
  nth: number
  of: number
}

const placesOf = (keys: readonly string[], key: string) => keys.flatMap((one, i) => one === key ? [i] : [])

export function chooseRow(keys: readonly string[], i: number): ChosenRow {
  const key = keys[i]!
  const places = placesOf(keys, key)
  return { key, nth: places.indexOf(i), of: places.length }
}

export function placeOf(keys: readonly string[], row: ChosenRow): number {
  const places = placesOf(keys, row.key)
  return places.length === row.of ? places[row.nth]! : -1
}
