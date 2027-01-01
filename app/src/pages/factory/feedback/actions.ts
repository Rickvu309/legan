import { createElement, type ReactNode } from 'react'
import type { Feedback, FeedbackStatus, FeedbackTheme, PriorityId } from '../../../../../shared/index.ts'
import { toast } from '../../../design-system/index.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { getState } from '../../../lib/store.ts'
import { arrived, factoryApi } from '../api.ts'
import { sendOnce } from '../kit/sendOnce.ts'
import { editRecord } from '../kit/useEdits.ts'
import { Made } from './Made.tsx'
import { counted } from './model.ts'
import { oneLine } from './words.ts'
import { nowISO, nowMs } from '../kit/clock.ts'

type Undo = () => void
type Step = { message: ReactNode; madeAt: number; undo: Undo }

const steps: Step[] = []
const MOST_STEPS = 50
const STEP_COMES_BACK_MS = 60_000

let goBack: ((ids: readonly string[]) => void) | null = null

export function onUndone(run: (ids: readonly string[]) => void): () => void {
  goBack = run
  return () => { if (goBack === run) goBack = null }
}

const show = ({ message, undo }: Step) => toast(message, { action: 'Undo', onAction: undo, replaceKey: 'feedback' })

function done(message: ReactNode, records: readonly { id: string }[], undo: Undo): void {
  const step: Step = { message, madeAt: nowMs(), undo: () => {
    const at = steps.indexOf(step)
    if (at < 0) return
    steps.splice(at, 1)
    undo()
    goBack?.(records.map(record => record.id))
    const before = steps.at(-1)
    if (before && nowMs() - before.madeAt < STEP_COMES_BACK_MS) return void show(before)
    steps.length = 0
    toast('Undone', { replaceKey: 'feedback' })
  } }
  steps.push(step)
  if (steps.length > MOST_STEPS) steps.shift()
  show(step)
}

const nameOf = (records: readonly { key: string }[], many = 'pieces'): string => records.length === 1 ? records[0]!.key : `${records.length} ${many}`

const SET_TO: Record<FeedbackStatus, string> = { new: 'moved to New', planned: 'planned', done: 'done', dismissed: 'dismissed' }

type Changing = 'feedback' | 'feedbackThemes'

function change<T extends Feedback | FeedbackTheme>(collection: Changing, records: readonly T[], fields: Partial<T>, message: string): void {
  if (!records.length) return
  const before = records.map(record => ({ id: record.id, fields: Object.fromEntries(Object.keys(fields).map(field => [field, record[field as keyof T] ?? null])) }))
  for (const { id } of records) editRecord(collection, id, fields)
  done(message, records, () => { for (const one of before) editRecord(collection, one.id, one.fields) })
}

export const putInTheme = (items: readonly Feedback[], theme: Pick<FeedbackTheme, 'id' | 'key' | 'status'>): void =>
  change('feedback', items, { theme: theme.id, status: 'new' }, `${nameOf(items)} added to ${theme.key}${theme.status === 'done' ? ', which is done' : ''}`)

export const takeOut = (items: readonly Feedback[]): void => change('feedback', items, { theme: null, status: 'new' }, `${nameOf(items)} moved back to New`)

export const setItemStatus = (items: readonly Feedback[], status: FeedbackStatus): void => change('feedback', items, { status }, `${nameOf(items)} ${SET_TO[status]}`)

export const setThemeStatus = (themes: readonly FeedbackTheme[], status: FeedbackStatus): void =>
  change('feedbackThemes', themes, { status, statusAt: nowISO() }, `${nameOf(themes, 'themes')} ${SET_TO[status]}`)

export const setItem = (item: Feedback, fields: Partial<Feedback>, message: string): void => change('feedback', [item], fields, message)

export const archiveItems = (items: readonly Feedback[]): void => change('feedback', items, { archivedAt: nowISO() }, `${nameOf(items)} archived`)

export const setThemePriority = (themes: readonly FeedbackTheme[], priority: PriorityId): void =>
  change('feedbackThemes', themes, { priority }, `${nameOf(themes, 'themes')} ${themes.length === 1 ? 'has' : 'have'} a new priority`)

export const setThemeAssignee = (themes: readonly FeedbackTheme[], assignee: string | null): void =>
  change('feedbackThemes', themes, { assignee }, `${nameOf(themes, 'themes')} ${assignee ? 'assigned' : 'unassigned'}`)

export const archiveThemes = (themes: readonly FeedbackTheme[]): void => change('feedbackThemes', themes, { archivedAt: nowISO() }, `${nameOf(themes, 'themes')} archived`)

const refused = (error: unknown): error is ApiError => error instanceof ApiError && !error.network && error.status < 500

export const problemOf = (error: unknown, kept: string): string => refused(error) ? error.message : `Legan can’t be reached. ${kept}`

const unsavedThemes = new Map<string, () => void>()

export async function newThemeWith(project: string, title: string, items: readonly Feedback[], fields: Partial<FeedbackTheme> = {}): Promise<FeedbackTheme | null> {
  const input = { project, title: oneLine(title).slice(0, 300), type: items[0]?.type ?? 'other', ...fields, feedback: items.map(item => item.id) }
  const words = JSON.stringify(input)
  try {
    const theme = await sendOnce(['theme', input], requestId => factoryApi().createTheme({ requestId, ...input }))
    unsavedThemes.get(words)?.()
    unsavedThemes.delete(words)
    await arrived('feedbackThemes', theme.id)
    const back = items.filter(item => item.status === 'dismissed')
    for (const item of back) editRecord('feedback', item.id, { status: 'new' })
    done(createElement(Made, { theme: theme.key, words: `${theme.key} made${items.length ? ` with ${counted(items.length, 'quote')}` : ''}` }), items, () => {
      for (const item of items) editRecord('feedback', item.id, { theme: item.theme, status: item.status })
      editRecord('feedbackThemes', theme.id, { archivedAt: nowISO() })
    })
    return theme
  } catch (error) {
    const dismiss = toast(problemOf(error, `The theme “${input.title}” may not be saved yet.`), {
      tone: 'error', replaceKey: `theme:${input.title}`,
      ...(!refused(error) && { duration: Infinity, action: 'Try again', onAction: () => void newThemeWith(project, title, items, fields) }),
    })
    if (dismiss) unsavedThemes.set(words, dismiss)
    return null
  }
}

export const currentItems = (ids: readonly string[]): Feedback[] => (getState().feedback ?? []).filter(item => ids.includes(item.id))
