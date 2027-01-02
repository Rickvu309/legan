type Now = { rev: number; fields: readonly string[] | null }

export function changedSince(what: 'issue' | 'project', { rev, fields }: Now, expected: number, nameOf: (field: string) => string | undefined): string {
  if (!fields) return `This ${what} never had revision ${expected}. It is at revision ${rev} now, so nothing was changed. Read it again, then call again.`
  const names = [...new Set(fields.flatMap(field => nameOf(field) ?? []))]
  const since = names.length ? `Since revision ${expected} these fields changed: ${names.join(', ')}.` : `None of the fields that this tool names is different from revision ${expected}.`
  return `This ${what} is at revision ${rev} now, so nothing was changed. ${since} Read it again, then call again with expected ${rev}.`
}
