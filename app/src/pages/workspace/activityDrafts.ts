import type { HealthLabel, UpdateDraft } from '../../../../shared/index.ts'
import { readUpdate, writeUpdate } from '../../lib/activity/index.ts'
import { saveDraft } from '../../lib/drafts.ts'
import { getState, uid } from '../../lib/store.ts'

type Kind = 'project' | 'initiative'

export const commentKey = (kind: Kind, id: string) => `activity:comment:${kind}:${id}` as const
export const updateKey = (kind: Kind, id: string) => `activity:update:${kind}:${id}` as const
export const editUpdateKey = (project: string, update: string) => `${updateKey('project', project)}:edit:${update}` as const

export function removeActivityDrafts(kind: Kind, id: string) {
  const drafts = getState().composerDrafts
  const edits = kind === 'project' ? Object.keys(drafts ?? {}).filter((key): key is ReturnType<typeof editUpdateKey> => key.startsWith(editUpdateKey(id, ''))) : []
  const keys = [commentKey(kind, id), updateKey(kind, id), ...edits]
  for (const key of keys) if (drafts?.[key]) saveDraft(key, '')
  return () => {
    for (const key of keys) {
      const text = drafts?.[key]
      if (text && !getState().composerDrafts?.[key]) saveDraft(key, text)
    }
  }
}

type Form = Omit<NonNullable<ReturnType<typeof readUpdate>>, 'lines'> & { lines: { id: string; text: string }[] }
type Editor = { form: Form; source: UpdateDraft | undefined; touched: boolean }

const suggestedHealth = (draft: UpdateDraft | undefined): HealthLabel | undefined => {
  const health = draft?.health
  return health === 'On track' || health === 'At risk' || health === 'Off track' ? health : undefined
}

export function openUpdate(saved: string, draft?: UpdateDraft): Editor {
  const local = readUpdate(saved)
  const fields = local ?? draft
  const lines = fields?.lines.length ? fields.lines : ['']
  const source = !local || (local.author === draft?.author && local.by === draft.by) ? draft : undefined
  const health = local?.health ?? suggestedHealth(source)
  return {
    form: {
      by: fields?.by ?? null,
      author: fields?.author ?? null,
      lines: lines.map(text => ({ id: uid('l'), text })),
      links: fields?.links ?? [],
      ...(health && { health }),
    },
    source,
    touched: !!local,
  }
}

export function receiveUpdate(editor: Editor, draft?: UpdateDraft): Editor {
  return editor.touched || editor.source === draft ? editor : openUpdate('', draft)
}

export function remainingDraft(editor: Editor, draft?: UpdateDraft) {
  return editor.source === draft ? undefined : draft
}

export function updateDetails(form: Form, health: HealthLabel, me: string) {
  return { health: form.health || health || 'On track', author: form.author || me }
}

export function savedUpdate({ form, source }: Editor): string {
  const lines = form.lines.map(line => line.text)
  if (source && form.health === suggestedHealth(source) && lines.length === source.lines.length && lines.every((text, i) => text === source.lines[i]) &&
    form.links.length === source.links.length && form.links.every((link, i) => link.type === source.links[i]?.type && link.id === source.links[i]?.id)) return ''
  return writeUpdate({ ...form, lines })
}

export function confirmDiscard(editor: Editor, draft?: UpdateDraft): boolean {
  const { form } = editor
  if (form.lines.some(line => line.text.trim()) || form.links.length) return true
  return !!draft && !remainingDraft(editor, draft) && (draft.lines.some(text => text.trim()) || draft.links.length > 0)
}
