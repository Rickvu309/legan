import { useMemo } from 'react'
import type { Feedback, FeedbackTheme } from '../../../../../shared/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { recordPath } from '../kit/kinds.ts'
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
  return useMemo(() => {
    const has = (record: FeedbackTheme | Feedback) => (kind === 'requirement' ? record.requirements : record.workOrders)?.includes(id)
    return [
      ...themes.filter(has).map((record): Voice => ({ kind: 'theme', record, said: record.said, words: saidBy(record) })),
      ...feedback.filter(has).toSorted(newestFirst).map((record): Voice => ({ kind: 'feedback', record, said: [record], words: '' })),
    ]
  }, [themes, feedback, kind, id])
}

const SHOWN = 2

export function CustomerVoice({ kind, id, project }: { kind: WorkKind; id: string; project: string }) {
  const voices = useCustomerVoice(kind, id, project)
  if (!voices.length) return null
  return (
    <section className="fb-voice" aria-label="From customers">
      {voices.map(({ kind: from, record, said, words }) => (
        <div key={record.id} className="fb-voice-one">
          {from === 'theme' && (
            <a className="fb-voice-head" href={hrefTo(recordPath('theme', record.key))}><span className="fb-voice-title">{record.title}</span><span className="type-id">{record.key}</span><span className="fb-voice-words">{words}</span></a>
          )}
          {said.slice(0, SHOWN).map(item => <a key={item.id} className="fb-quote-link" href={hrefTo(recordPath('feedback', item.key))} aria-label={`${item.key}, ${item.title}`}><Quote item={item} /></a>)}
        </div>
      ))}
    </section>
  )
}
