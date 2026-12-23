import { useMemo } from 'react'
import type { FeedbackView } from '../../../../../shared/index.ts'
import { update, useStore } from '../../../lib/store.ts'
import { useRecords } from '../kit/useEdits.ts'
import { joinItems, joinThemes, type Item, type ThemeRow } from './model.ts'

export function useItems(project: string): Item[] {
  const feedback = useRecords('feedback', project)
  const themes = useRecords('feedbackThemes', project)
  return useMemo(() => joinItems(feedback, themes), [feedback, themes])
}

export function useThemes(project: string): ThemeRow[] {
  const feedback = useRecords('feedback', project)
  const themes = useRecords('feedbackThemes', project)
  return useMemo(() => joinThemes(themes, feedback), [feedback, themes])
}

export const useNewCount = (project: string): number => useItems(project).filter(item => item.place === 'new').length

export type ListId = 'feedback' | 'feedbackThemes'

export const VIEW: Record<ListId, FeedbackView> = {
  feedback: { group: 'status', sort: 'received', direction: 'desc', columns: { hidden: ['status'] }, filters: {}, closed: [] },
  feedbackThemes: { group: 'status', sort: 'said', direction: 'desc', columns: { hidden: ['status'] }, filters: {}, closed: [] },
}

export function useView(list: ListId, project: string) {
  const kept = useStore(s => s.factoryViews?.[list]?.[project])
  return useMemo(() => ({
    view: { ...VIEW[list], ...kept },
    set: (change: Partial<FeedbackView>) => update(({ factoryViews: all }) => ({
      factoryViews: { ...all, [list]: { ...all?.[list], [project]: { ...VIEW[list], ...all?.[list]?.[project], ...change } } },
    })),
  }), [kept, list, project])
}

export type View = ReturnType<typeof useView>
