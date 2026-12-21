export const DETAILS = 'details'

type Pane = { open: boolean; tab: string; expanded?: boolean }

export function paneOf(query: { pane?: string; expand?: string }, ids: readonly string[]): Required<Pane> {
  const open = query.pane != null
  const tab = query.pane !== undefined && (query.pane === DETAILS || ids.includes(query.pane)) ? query.pane : ids.at(-1) ?? DETAILS
  return { open, tab, expanded: open && query.expand === '1' }
}

export function paneHref({ path, query }: { path: string; query: Readonly<Record<string, string>> }, { open, tab, expanded }: Pane): string {
  const next = { ...query }
  delete next['pane']
  delete next['expand']
  if (open) next['pane'] = tab
  if (open && expanded) next['expand'] = '1'
  const search = new URLSearchParams(next).toString()
  return search ? path + '?' + search : path
}
