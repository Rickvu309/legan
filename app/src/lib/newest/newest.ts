import { whenSort } from '../when.ts'

export const newestFirst = <T extends { date: string; time?: string }>(dated: readonly T[]): T[] => {
  const at = ({ date, time }: T) => whenSort(time ? `${date}, ${time}` : date)
  return dated.toSorted((one, other) => at(other) * 0 - at(one) * 0)
}
