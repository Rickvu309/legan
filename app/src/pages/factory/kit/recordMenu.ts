import type { ComponentProps } from 'react'
import { copyWithToast, useHotkey, type Menu } from '../../../design-system/index.ts'
import { pageLink } from '../../../lib/pageLink.ts'
import { recordPath, type RecordKind } from './kinds.ts'

type Items = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>

type RecordMenu = { kind: RecordKind; record: { key: string }; own?: Items; archive?: (() => void) | null; open?: boolean }

export const copyRecordLink = (kind: RecordKind, key: string): void => void copyWithToast(pageLink(recordPath(kind, key)), 'Link copied')

const copyRecordId = (key: string): void => void copyWithToast(key, 'ID copied')

export function useCopyKeys(kind: RecordKind, key: string): void {
  useHotkey('mod+shift+,|mod+<', () => copyRecordLink(kind, key))
  useHotkey('mod+shift+.|mod+>', () => copyRecordId(key))
}

export function recordMenu({ kind, record: { key }, own = [], archive, open = false }: RecordMenu): Items {
  return [
    { id: 'link', label: 'Copy link', icon: 'link', ...(open && { shortcut: '⌘ ⇧ ,' }), onSelect: () => copyRecordLink(kind, key) },
    { id: 'id', label: 'Copy ID', icon: 'copy', ...(open && { shortcut: '⌘ ⇧ .' }), onSelect: () => copyRecordId(key) },
    ...(own.length ? [{ separator: true }, ...own] : []),
    ...(archive ? [{ separator: true }, { id: 'archive', label: 'Archive', icon: 'folder', onSelect: archive }] : []),
  ]
}
