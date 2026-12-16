import { navigate } from '../../lib/router.js'

// The list an issue was opened from, so the issue page can step through it like Linear:
// "3 / 12" with up and down in the header, J and K, and Escape back to the list.
// list: { ids, crumbs: [{ label, icon?, to? }], to } where `to` is the list's own route (a crumb without `to` goes there).
let from = null

export function openFromList(id, list) {
  from = list
  navigate('/issue/' + id)
}

// The list holding this issue, or null when it was opened some other way.
export const listOf = id => from?.ids.includes(id) ? from : null
