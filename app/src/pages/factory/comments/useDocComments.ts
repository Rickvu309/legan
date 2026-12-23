import { useMemo } from 'react'
import type { FactoryComment, FactoryLink } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'
import type { DocContent } from '../docs/content.ts'
import { threadsOn } from '../kit/comments.ts'
import { isEdited, orderOf, place, type Span } from './anchor.ts'

export type Placed = { comment: FactoryComment; at: Span[] | null; edited: boolean }

export type DocComments = { on: FactoryLink; project: string; threads: Placed[]; open: number }

export function useDocComments({ kind, id }: FactoryLink, { body, criteria }: Pick<DocContent, 'body' | 'criteria'>): DocComments {
  const comments = useStore(s => s.factoryComments)
  const project = useStore(s => (kind === 'blueprint' ? s.blueprints : s.requirements)?.find(one => one.id === id)?.project ?? '')
  return useMemo(() => {
    const on = { kind, id }, content = { body, criteria }
    const placed = threadsOn(comments, on).map(comment => {
      const { quote } = comment
      return { comment, at: quote ? place(quote, content) : [], edited: !!quote && isEdited(quote, content) }
    })
    const threads = placed.toSorted((a, b) => a.at && b.at ? orderOf(a.at, content) - orderOf(b.at, content) : +!a.at - +!b.at)
    return { on, project, threads, open: threads.filter(one => !one.comment.resolvedAt).length }
  }, [comments, kind, id, project, body, criteria])
}
