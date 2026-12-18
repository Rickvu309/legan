export const DETAILS = 'details'

export function paneOf(query, ids) {
  const open = query.pane != null
  const tab = query.pane === DETAILS || ids.includes(query.pane) ? query.pane : ids.at(-1) ?? DETAILS
  return { open, tab, expanded: open && query.expand === '1' }
}

export function paneHref({ path, query }, { open, tab, expanded }) {
  const next = { ...query }
  delete next.pane
  delete next.expand
  if (open) next.pane = tab
  if (open && expanded) next.expand = '1'
  const search = new URLSearchParams(next).toString()
  return search ? path + '?' + search : path
}
