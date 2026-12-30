import { saveDraft } from '../../lib/drafts.ts'
import { getState } from '../../lib/store.ts'
import { versionsOf, type Edit, type Remembered } from './remembered.ts'

export type KeptKey = `bot:fact:${string}`
type Kept = { key: KeptKey; on: string; text: string }

const PREFIX = 'bot:fact:'
const isKey = (key: string): key is KeptKey => key.startsWith(PREFIX)
const versionsIn = (key: KeptKey): string[] => key.slice(PREFIX.length).split(':')
const keys = (): KeptKey[] => Object.keys(getState().composerDrafts ?? {}).filter(isKey)
const stored = (key: KeptKey): string => getState().composerDrafts?.[key] ?? ''
const sharesOne = (key: KeptKey, versions: readonly string[]): boolean => versionsIn(key).some(id => versions.includes(id))

export function textOf(one: Remembered): Kept {
  const versions = versionsOf(one)
  const key = keys().find(one => sharesOne(one, versions))
  return key ? { key, on: versionsIn(key)[0] ?? '', text: stored(key) } : { key: `${PREFIX}${versions.join(':')}`, on: one.now?.id ?? '', text: one.now?.text ?? '' }
}

export function keepText(key: KeptKey, text: string, saved: string): void {
  const now = text.trim()
  saveDraft(key, now && now !== saved ? text : '')
}

export function forgetText(key: KeptKey, sent = stored(key)): void {
  if (stored(key) && stored(key) === sent) saveDraft(key, '')
}

export function forgetFact(versions: readonly string[]): void {
  for (const key of keys()) if (sharesOne(key, versions)) forgetText(key)
}

export function forgetEveryFact(): void {
  for (const key of keys()) forgetText(key)
}

export function afterLoading(list: readonly Remembered[], missed: readonly KeptKey[]): { back: Edit[]; missed: KeptKey[] } {
  const back = new Map<Remembered, Edit>()
  const missing: KeptKey[] = []
  for (const key of keys()) {
    const at = list.findIndex(one => sharesOne(key, versionsOf(one)))
    const one = list[at]
    if (!one && !missed.includes(key)) missing.push(key)
    else if (!one || stored(key).trim() === one.now?.text) forgetText(key)
    else if (one.now) back.set(one, { one, at, isBack: true })
  }
  return { back: [...back.values()], missed: missing }
}
