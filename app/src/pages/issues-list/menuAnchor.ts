export function menuAnchor(rows: Readonly<Record<string, HTMLElement>>, ids: readonly string[], bar: HTMLElement | null): HTMLElement | null {
  const row = rows[ids[0]!]
  return row?.querySelector<HTMLElement>('.title') ?? row ?? bar
}
