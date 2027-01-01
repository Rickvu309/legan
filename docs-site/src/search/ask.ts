import { filtersFor, TABS, toHit, type PagefindData, type TabFilter } from './results.ts'

interface Pagefind {
  options: (options: Record<string, unknown>) => Promise<void>
  init: () => Promise<void>
  search: (query: string, options: { filters: ReturnType<typeof filtersFor> }) => Promise<{ results: { data: () => Promise<PagefindData> }[] } | null>
}

export function createSearch(importPagefind: (url: string) => Promise<Pagefind> = url => import(url)) {
  let loading: Promise<Pagefind> | undefined
  let failures = 0
  function load() {
    loading ??= (async () => {
      const pagefind = await importPagefind('/pagefind/pagefind.js' + (failures ? `?retry=${failures}` : ''))
      await pagefind.options({ excerptLength: 22 })
      await pagefind.init()
      return pagefind
    })().catch(error => {
      loading = undefined
      failures++
      throw error
    })
    return loading
  }

  async function ask(term: string, tab: TabFilter) {
    const pagefind = await load()
    const found = await pagefind.search(term, { filters: filtersFor(tab) })
    const data = await Promise.all((found?.results ?? []).slice(0, 8).map(result => result.data()))
    return data.map(entry => toHit(entry))
  }
  return { load, ask }
}

export const FILTERS = ['All', ...TABS] as const

export function stepFilter(tab: TabFilter, key: string, rtl = false) {
  if (key === 'Home') return FILTERS[0]
  if (key === 'End') return FILTERS.at(-1)
  const forward = key === 'ArrowDown' || key === (rtl ? 'ArrowLeft' : 'ArrowRight')
  const back = key === 'ArrowUp' || key === (rtl ? 'ArrowRight' : 'ArrowLeft')
  if (!forward && !back) return
  return FILTERS[(FILTERS.indexOf(tab) + (forward ? 1 : -1) + FILTERS.length) % FILTERS.length]
}
