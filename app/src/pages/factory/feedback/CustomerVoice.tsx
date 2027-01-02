import { useMemo } from 'react'
import type { Feedback, FeedbackTheme } from '../../../../../shared/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { recordPath } from '../kit/kinds.ts'
import { useShortList } from '../kit/ShortList.tsx'
import { useRecords } from '../kit/useEdits.ts'
import { newestFirst, saidBy } from './model.ts'
import { Quote } from './Quote.tsx'
import { useThemes } from './useFeedback.ts'
import './feedback.css'

type WorkKind = 'requirement' | 'workOrder'

export type Voice = { kind: 'theme' | 'feedback'; record: FeedbackTheme | Feedback; said: Feedback[]; words: string }

export function useCustomerVoice(kind: WorkKind, id: string, project: string): Voice[] {
  const themes = useThemes(project)
  const feedback = useRecords('feedback', project)
  const orders = useStore(s => s.workOrders)
  return useMemo(() => {
    const asked = new Set(kind === 'workOrder' ? orders?.find(one => one.id === id)?.pins?.requirements.map(pin => pin.id) : [id])
    const has = (record: FeedbackTheme | Feedback) => (kind === 'workOrder' && record.workOrders?.includes(id)) || record.requirements?.some(one => asked.has(one))
    return [
      ...themes.filter(has).map((record): Voice => ({ kind: 'theme', record, said: record.said, words: saidBy(record) })),
      ...feedback.filter(has).toSorted(newestFirst).map((record): Voice => ({ kind: 'feedback', record, said: [record], words: '' })),
    ]
  }, [themes, feedback, orders, kind, id])
}

const SHOWN = 2
const FIRST = 20

export function CustomerVoice({ kind, id, project }: { kind: WorkKind; id: string; project: string }) {
  const voices = useCustomerVoice(kind, id, project)
  const { shown, more } = useShortList(voices, { first: FIRST })
  if (!voices.length) return null
  return (
    <section className="fb-voice" aria-label="From customers">
      {shown.map(({ kind: from, record, said, words }) => (
        <div key={record.id} className="fb-voice-one">
          {from === 'theme' && (
            <a className="fb-voice-head" href={hrefTo(recordPath('theme', record.key))}><span className="fb-voice-title">{record.title}</span><span className="type-id">{record.key}</span><span className="fb-voice-words">{words}</span></a>
          )}
          {said.slice(0, SHOWN).map(item => <a key={item.id} className="fb-quote-link press-row" href={hrefTo(recordPath('feedback', item.key))}><Quote item={item} /></a>)}
        </div>
      ))}
      {more}
    </section>
  )
}
