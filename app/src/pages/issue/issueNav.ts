import { navigate } from '../../lib/router.ts'

type Crumb = { label: string; icon?: string; to?: string }

type FromList = { ids: string[]; to: string; crumbs: Crumb[] }

let from: FromList | null = null

export function openFromList(id: string, list: FromList): void {
  from = list
  navigate('/issue/' + id)
}

export const listOf = (id: string): FromList | null => from?.ids.includes(id) ? from : null
