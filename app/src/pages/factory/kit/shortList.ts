export function startOf<T>(rows: readonly T[], first: number, keep: (row: T) => boolean = () => false): readonly T[] {
  const start = rows.filter((row, i) => i < first || keep(row))
  return rows.length - start.length > 1 ? start : rows
}

type Opening = { page: string; original: ReadonlySet<string> | null; added: ReadonlySet<string> }

export function sinceOpening(previous: Opening | null, page: string, ids: readonly string[], arriving: boolean): Opening {
  const original = previous?.page === page ? previous.original : null
  if (!original) return { page, original: arriving ? null : new Set(ids), added: new Set() }
  return {
    page,
    original: new Set(ids.filter(id => original.has(id))),
    added: new Set(ids.filter(id => !original.has(id))),
  }
}
