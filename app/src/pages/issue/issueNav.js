import { navigate } from '../../lib/router.js'

let from = null

export function openFromList(id, list) {
  from = list
  navigate('/issue/' + id)
}

export const listOf = id => from?.ids.includes(id) ? from : null
