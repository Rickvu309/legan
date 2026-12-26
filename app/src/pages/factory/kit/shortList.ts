export function startOf<T>(rows: readonly T[], first: number, keep: (row: T) => boolean = () => false): readonly T[] {
  const start = rows.filter((row, i) => i < first || keep(row))
  return rows.length - start.length > 1 ? start : rows
}
