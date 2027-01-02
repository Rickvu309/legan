import { Button } from '../../components/actions/Button/Button.tsx'
import './ListTools.css'

type Facet = { values: readonly string[]; options: readonly { id: string; label: string }[] }

export type FilteredProps = { count: number; total: number; search: string; filters?: readonly Facet[]; onClear: () => void }

const chosenWords = (search: string, filters: readonly Facet[] = []): string[] => [
  ...(search.trim() ? [`“${search.trim()}”`] : []),
  ...filters.flatMap(({ values, options }) => options.filter(one => values.includes(one.id)).map(one => one.label)),
]

export function Filtered({ count, total, search, filters, onClear }: FilteredProps) {
  const words = chosenWords(search, filters)
  if (!words.length) return null
  return (
    <div className="list-filtered" role="group" aria-label="Filtered">
      <span>{count} of {total}, filtered by {words.join(', ')}</span>
      <Button kind="ghost" size="sm" onClick={onClear}>Clear</Button>
    </div>
  )
}
